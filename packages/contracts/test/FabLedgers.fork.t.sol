// Not covered here: the Grader's verdicts (test/Grader.fork.t.sol), lessons that reuse other chips, and a change in TapeOut's own fees part way through a run. The sequences are random and bounded: 16 runs of 30 moves by default, on a fork of X Layer.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test, console} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CourseFixture} from "./CourseFixture.sol";
import {Course} from "../script/course/Course.sol";
import {Chips} from "../script/course/Chips.sol";
import {Fab} from "../src/Fab.sol";
import {ITransistors} from "../src/interfaces/ITapeOut.sol";

/// Makes random money moves against the Fab and keeps its own books of what each one should have done.
contract LedgerHandler is Test {
    Fab internal fab;
    IERC20 internal bem;
    ITransistors internal parts;
    address internal operator;
    address internal relay;
    uint256 internal tapeoutFee;
    uint256 internal lessons;

    bytes internal constant RIGHT = hex"00000002000002";
    bytes internal constant WRONG = hex"0000000200000200000003000003";

    uint256 public incomeIn;
    uint256 public incomeOut;
    uint256 public floatIn;
    uint256 public floatSpent;
    uint256 public floatOut;
    uint256 public stray;
    uint256 public bemIn;
    uint256 public bemSpent;
    uint256 public bemOut;
    uint256 public paidChips;
    uint256 public freeChips;
    uint256 internal newLearners;

    constructor(Fab fab_, address operator_, address relay_, uint256 lessons_) {
        fab = fab_;
        bem = fab_.bem();
        parts = fab_.parts();
        operator = operator_;
        relay = relay_;
        tapeoutFee = fab_.circuits().TAPEOUT_FEE();
        lessons = lessons_;
        floatIn = fab_.okbFloat();
        bemIn = bem.balanceOf(address(fab_));
    }

    function pay(uint256 who, uint256 lessonSeed, bool wrong) external {
        address learner = address(uint160(0x1000 + who % 5));
        uint256 lessonId = 1 + lessonSeed % lessons;
        uint256 price = fab.priceOf(lessonId);
        uint256 cost = _cost(wrong ? 2 : 1);
        vm.deal(learner, price);
        vm.prank(learner);
        try fab.tapeOut{value: price}(lessonId, wrong ? WRONG : RIGHT, 1, 1) {
            incomeIn += price - tapeoutFee;
            bemSpent += cost;
            ++paidChips;
        } catch {}
    }

    function sponsor(uint256 keySeed, uint256 lessonSeed, bool wrong) external {
        _sponsor(1 + keySeed % 12, lessonSeed, wrong);
    }

    /// A free chip for a learner no earlier move can have used: a new key every call.
    function sponsorNewLearner(uint256 lessonSeed, bool wrong) external {
        _sponsor(1000 + newLearners++, lessonSeed, wrong);
    }

    function _sponsor(uint256 key, uint256 lessonSeed, bool wrong) internal {
        bytes memory netlist = wrong ? WRONG : RIGHT;
        address learner = vm.addr(key);
        uint256 lessonId = 1 + lessonSeed % lessons;
        Fab.Design memory design = Fab.Design({
            learner: learner,
            lessonId: lessonId,
            netlistHash: keccak256(netlist),
            nIn: 1,
            nOut: 1,
            nonce: fab.freeTriesUsed(learner, lessonId),
            deadline: block.timestamp + 1 hours
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, fab.designDigest(design));
        uint256 cost = _cost(wrong ? 2 : 1);
        vm.prank(relay);
        try fab.tapeOutSponsored(design, abi.encodePacked(r, s, v), netlist) {
            floatSpent += tapeoutFee;
            bemSpent += cost;
            ++freeChips;
        } catch {}
    }

    function fund(uint256 amount) external {
        amount = bound(amount, 0, 0.05 ether);
        vm.deal(address(this), amount);
        fab.fundOkbFloat{value: amount}();
        floatIn += amount;
    }

    /// OKB that lands on the Fab without a call, as a forced send would.
    function force(uint256 amount) external {
        amount = bound(amount, 1, 0.05 ether);
        vm.deal(address(fab), address(fab).balance + amount);
        stray += amount;
    }

    function credit() external {
        try fab.creditStrayOkb() {
            floatIn += stray;
            stray = 0;
        } catch {}
    }

    function withdrawIncome(uint256 amount) external {
        amount = bound(amount, 0, fab.okbIncome());
        vm.prank(operator);
        fab.withdrawIncome(amount);
        incomeOut += amount;
    }

    function withdrawFloat(uint256 okb, uint256 bemAmount) external {
        okb = bound(okb, 0, fab.okbFloat() / 4);
        bemAmount = bound(bemAmount, 0, bem.balanceOf(address(fab)) / 4);
        vm.prank(operator);
        fab.withdrawFloat(okb, bemAmount);
        floatOut += okb;
        bemOut += bemAmount;
    }

    function overdraw(uint256 extra, bool income) external {
        extra = bound(extra, 1, 1 ether);
        vm.prank(operator);
        if (income) {
            try fab.withdrawIncome(fab.okbIncome() + extra) {
                incomeOut += fab.okbIncome() + extra;
            } catch {}
        } else {
            try fab.withdrawFloat(fab.okbFloat() + extra, 0) {
                floatOut += fab.okbFloat() + extra;
            } catch {}
        }
    }

    function setPrice(uint256 lessonSeed, uint256 price) external {
        price = bound(price, tapeoutFee, 0.02 ether);
        vm.prank(operator);
        fab.setPrice(1 + lessonSeed % lessons, price);
    }

    function topUpBem(uint256 amount) external {
        amount = bound(amount, 0, 5e6);
        deal(address(bem), address(this), amount);
        bem.transfer(address(fab), amount);
        bemIn += amount;
    }

    function passTime(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 0, 30 hours));
    }

    function _cost(uint256 nands) internal view returns (uint256) {
        return parts.mintPrice() * nands + parts.protocolFee();
    }
}

/// Invariants M1 and M2, and the parts half of S4, under random sequences of every money move.
contract FabLedgersForkTest is CourseFixture {
    LedgerHandler internal handler;
    uint256 internal payoutOkbAtStart;
    uint256 internal payoutBemAtStart;

    function setUp() public {
        _setUpCourse();
        // Two lessons with the NOT gate's pins and no lesson required first, both free.
        for (uint256 i = 0; i < 2; ++i) {
            uint256 lessonId = _addStandalone(Course.NOT);
            vm.prank(operator);
            fab.setFree(lessonId, true);
        }
        deal(address(bem), address(fab), 40e6);
        handler = new LedgerHandler(fab, operator, relay, 2);
        payoutOkbAtStart = payout.balance;
        payoutBemAtStart = bem.balanceOf(payout);
        targetContract(address(handler));
    }

    /// Invariant M1: every wei the Fab holds is income, float, or OKB that arrived without a call
    /// and is not yet on a ledger. The two ledgers never claim more than is there.
    function invariant_LedgersAccountForEveryWei() public view {
        assertEq(fab.okbIncome() + fab.okbFloat() + handler.stray(), address(fab).balance, "OKB off the ledgers");
    }

    /// Invariant M1: the ledgers never mix. Each one is exactly what went into it less what left it.
    function invariant_EachLedgerIsOnlyWhatWentIntoIt() public view {
        assertEq(fab.okbIncome(), handler.incomeIn() - handler.incomeOut(), "income ledger");
        assertEq(fab.okbFloat(), handler.floatIn() - handler.floatSpent() - handler.floatOut(), "OKB float ledger");
        assertEq(
            bem.balanceOf(address(fab)), handler.bemIn() - handler.bemSpent() - handler.bemOut(), "BEM float"
        );
    }

    /// Invariant M2: the payout address received exactly what the operator withdrew, and nobody else anything.
    function invariant_PayoutReceivedExactlyWhatWasWithdrawn() public view {
        assertEq(payout.balance - payoutOkbAtStart, handler.incomeOut() + handler.floatOut(), "OKB to payout");
        assertEq(bem.balanceOf(payout) - payoutBemAtStart, handler.bemOut(), "BEM to payout");
        assertEq(operator.balance, 0, "the operator holds nothing");
        assertEq(relay.balance, 0, "the relay holds nothing");
    }

    /// Invariant S4: after any sequence the Fab holds no parts and has left no allowance.
    function invariant_NoPartsAndNoAllowanceLeftBehind() public view {
        assertEq(parts.balanceOf(address(fab), 0), 0, "NAND parts left in the Fab");
        assertEq(parts.balanceOf(address(fab), 1), 0, "LATCH parts left in the Fab");
        assertEq(bem.allowance(address(fab), address(parts)), 0, "allowance left to the parts contract");
    }

    /// The runs are not empty: at the end of each one, both doors still make a chip, and the count
    /// of chips made along the way is printed.
    function afterInvariant() public {
        console.log("chips made in this run, paid and free:", handler.paidChips(), handler.freeChips());
        uint256 paid = handler.paidChips();
        uint256 free = handler.freeChips();
        vm.warp(block.timestamp + 2 days);
        vm.prank(operator);
        fab.withdrawFloat(0, 0);
        handler.topUpBem(5e6);
        handler.fund(0.05 ether);
        handler.pay(0, 0, false);
        handler.sponsorNewLearner(0, true);
        assertEq(handler.paidChips(), paid + 1, "the paid door is shut in this setup");
        assertEq(handler.freeChips(), free + 1, "the free door is shut in this setup");
        invariant_LedgersAccountForEveryWei();
        invariant_EachLedgerIsOnlyWhatWentIntoIt();
    }
}
