// Attacks on Sillu's money (attacker goal 2; P1 to P3, M1, M2, M5, M6, T1, S4, S6), carried out against the live Fab and SilluTreasury in a fork with the floats funded: 5 BEM and 1 OKB. Every test asserts that the attack is refused or that each coin went exactly where the ledgers say. Not covered here: what BEM and OKB are worth against each other (the Fab cannot know; the report works the numbers), a BEM token or a TapeOut processor that changes its own rules (their owner is trusted in the threat model), and long random sequences of money moves, which test/FabLedgers.fork.t.sol already runs.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AttackFixture} from "./AttackFixture.t.sol";
import {Fab} from "../../src/Fab.sol";
import {SilluTreasury} from "../../src/SilluTreasury.sol";
import {NetlistReader} from "../../src/NetlistReader.sol";
import {Course} from "../../script/course/Course.sol";
import {Netlist} from "../../script/course/Netlist.sol";
import {Chips} from "../../script/course/Chips.sol";
import {CourseOrder} from "../CourseOrder.sol";

interface IPartsTransfer {
    function safeTransferFrom(address from, address to, uint256 id, uint256 value, bytes calldata data) external;
    function safeBatchTransferFrom(
        address from,
        address to,
        uint256[] calldata ids,
        uint256[] calldata values,
        bytes calldata data
    ) external;
}

/// Sends its whole balance to a target that has no way to refuse it.
contract ForcedSender {
    constructor(address payable target) payable {
        selfdestruct(target);
    }
}

/// A token that claims the caller holds some of it, and whose transfer calls back into a target
/// with whatever the attacker loaded, recording how that call ended.
contract CallbackToken {
    address public target;
    bytes public payload;
    uint256 public value;
    bool public called;
    bool public succeeded;
    bytes public answer;

    function load(address target_, bytes calldata payload_, uint256 value_) external payable {
        target = target_;
        payload = payload_;
        value = value_;
        called = false;
        succeeded = false;
        answer = "";
    }

    function balanceOf(address) external pure returns (uint256) {
        return 1e18;
    }

    function transfer(address, uint256) external returns (bool) {
        called = true;
        (succeeded, answer) = target.call{value: value}(payload);
        return true;
    }

    receive() external payable {}
}

contract MoneyAttackTest is AttackFixture {
    using Netlist for Netlist.Chip;

    function setUp() public {
        _enterFork();
        _fundFloats();
    }

    function _ledgersHold() internal view {
        assertEq(address(fab).balance, fab.okbIncome() + fab.okbFloat(), "the Fab's OKB is not what its two ledgers say");
    }

    // ---------------------------------------------------------------- the paid door (P1, P2, P3)

    function testFuzz_Paid_OnlyTheExactPriceIsTaken(uint256 sent) public {
        uint256 price = fab.priceOf(Course.NOT);
        sent = bound(sent, 0, 1 ether);
        vm.assume(sent != price);
        Netlist.Chip memory chip = Chips.notGate();
        vm.deal(attacker, sent);
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Fab.WrongPrice.selector, price, sent));
        fab.tapeOut{value: sent}(Course.NOT, chip.nl, 1, 1);
        assertEq(attacker.balance, sent, "a wrong amount was kept");
    }

    /// P1: a price that moves between a learner's quote and their transaction, up or down, costs
    /// the learner nothing. They are never charged a price they did not send.
    function test_Paid_APriceMovedInFrontOfALearnerCostsThemNothing() public {
        uint256 quoted = fab.priceOf(Course.NOT);
        Netlist.Chip memory chip = Chips.notGate();
        vm.deal(victim, quoted);

        uint256[2] memory moved = [quoted * 50, tapeoutFee];
        for (uint256 i = 0; i < 2; ++i) {
            vm.prank(operator);
            fab.setPrice(Course.NOT, moved[i]);
            vm.prank(victim);
            vm.expectRevert(abi.encodeWithSelector(Fab.WrongPrice.selector, moved[i], quoted));
            fab.tapeOut{value: quoted}(Course.NOT, chip.nl, 1, 1);
            assertEq(victim.balance, quoted, "the learner paid at a price they did not agree to");
        }
        _ledgersHold();
    }

    /// P2, M1, S4, M6 over the whole course: for each of the 16 chips, the income ledger grows by
    /// the price less TapeOut's fee, the BEM float falls by exactly the parts and purchase fees,
    /// never above the ceiling, no part and no allowance stays behind, and the OKB the Fab holds is
    /// what its two ledgers say.
    function test_Paid_EveryChipOfTheCourseMovesExactlyPriceFeeAndParts() public {
        uint256[17] memory ids;
        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        uint256 mostBem;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            Netlist.Chip memory chip = Course.referenceChip(k, address(circuits), ids);
            uint256 income = fab.okbIncome();
            uint256 okbFloat = fab.okbFloat();
            uint256 bemFloat = bem.balanceOf(address(fab));

            ids[k] = _passLesson(attacker, k, ids, lessons[k]);

            uint256 kinds = (chip.nands == 0 ? 0 : 1) + (chip.latches == 0 ? 0 : 1);
            uint256 bemSpent = bemFloat - bem.balanceOf(address(fab));
            assertEq(fab.okbIncome() - income, fab.priceOf(lessons[k]) - tapeoutFee, "income is not the price less TapeOut's fee");
            assertEq(fab.okbFloat(), okbFloat, "a paid chip touched the OKB float");
            assertEq(bemSpent, parts.mintPrice() * (chip.nands + chip.latches) + parts.protocolFee() * kinds, "BEM spent");
            assertLe(bemSpent, fab.maxBemPerChip(), "a chip cost more BEM than the ceiling");
            assertEq(parts.balanceOf(address(fab), 0) + parts.balanceOf(address(fab), 1), 0, "a part stayed in the Fab");
            assertEq(bem.allowance(address(fab), address(parts)), 0, "an allowance stayed behind");
            assertEq(circuits.ownerOf(ids[k]), attacker, "the chip is not in its maker's wallet");
            _ledgersHold();
            if (bemSpent > mostBem) mostBem = bemSpent;
        }
        console.log("most BEM one course chip took from the float (base units):", mostBem);
        console.log("income per chip, price less TapeOut's fee (wei):", fab.priceOf(1) - tapeoutFee);
    }

    /// P3 and S3: a chip that is refused, whoever refuses it and for whatever reason, moves no
    /// coin, mints no part and leaves no chip behind.
    function test_Paid_ARefusedChipMovesNothing() public {
        uint256 price = fab.priceOf(Course.NOT);
        Netlist.Chip memory good = Chips.notGate();
        // Nine memory parts: short enough for the lesson's netlist limit, one part over its eight.
        Netlist.Chip memory tooBig = Netlist.start(1);
        for (uint256 i = 0; i < 9; ++i) {
            (, uint256 pos) = tooBig.latch();
            tooBig.drive(pos, tooBig.pin(0));
        }
        bytes[5] memory netlists = [
            abi.encodePacked(good.nl, bytes1(0x00)),
            hex"00000009000009",
            hex"03000002000002",
            tooBig.nl,
            good.nl
        ];
        uint32[5] memory nIn = [uint32(1), 1, 1, 1, 2];
        bytes4[5] memory why = [
            NetlistReader.TruncatedRecord.selector,
            bytes4(keccak256("Error(string)")),
            NetlistReader.UnknownRecord.selector,
            Fab.TooManyParts.selector,
            Fab.PinMismatch.selector
        ];

        bytes32 before = _moneyFingerprint();
        vm.deal(attacker, price);
        for (uint256 i = 0; i < netlists.length; ++i) {
            vm.prank(attacker);
            (bool ok, bytes memory reason) =
                address(fab).call{value: price}(abi.encodeCall(Fab.tapeOut, (Course.NOT, netlists[i], nIn[i], 1)));
            assertFalse(ok, "a bad chip was taken");
            assertEq(_selector(reason), why[i], "refused for another reason");
            assertEq(_moneyFingerprint(), before, "a refused chip moved something");
            assertEq(attacker.balance, price, "a refused chip cost its sender");
        }
    }

    function _moneyFingerprint() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                address(fab).balance,
                fab.okbIncome(),
                fab.okbFloat(),
                bem.balanceOf(address(fab)),
                bem.allowance(address(fab), address(parts)),
                parts.minted(),
                parts.owed(address(treasury)),
                circuits.nextId(),
                credential.issued()
            )
        );
    }

    /// P3: with the BEM float one unit short of a chip's parts, the tape-out is refused before the
    /// learner is charged, and it goes through again once the float is topped up.
    function test_Paid_AFloatOneUnitShortChargesNobody() public {
        uint256 price = fab.priceOf(Course.NOT);
        Netlist.Chip memory chip = Chips.notGate();
        uint256 cost = parts.mintPrice() + parts.protocolFee();
        uint256 held = bem.balanceOf(address(fab));
        uint256 income = fab.okbIncome();
        vm.prank(operator);
        fab.withdrawFloat(0, held - (cost - 1));

        vm.deal(attacker, price);
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Fab.BemFloatTooLow.selector, cost, cost - 1));
        fab.tapeOut{value: price}(Course.NOT, chip.nl, 1, 1);
        assertEq(attacker.balance, price, "charged for a chip that was never made");
        assertEq(fab.okbIncome(), income, "income from a chip that was never made");

        deal(address(bem), address(fab), cost);
        vm.prank(attacker);
        uint256 id = fab.tapeOut{value: price}(Course.NOT, chip.nl, 1, 1);
        assertEq(grader.passedBy(id), attacker, "the float's last unit still makes a chip");
        assertEq(bem.balanceOf(address(fab)), 0, "spent to its last unit");
    }

    // ---------------------------------------------------------------- the three ledgers (M1, M2)

    /// M1: OKB pushed into the Fab without a call cannot be taken as income by anyone. It can only
    /// be moved into the float, by anyone, once.
    function test_ForcedOkb_CanOnlyJoinTheFloat() public {
        _pay(victim, Course.NOT, Chips.notGate());
        uint256 income = fab.okbIncome();
        uint256 okbFloat = fab.okbFloat();
        vm.deal(address(this), 0.5 ether);
        new ForcedSender{value: 0.5 ether}(payable(address(fab)));
        assertEq(address(fab).balance, income + okbFloat + 0.5 ether, "the forced OKB arrived");
        assertEq(fab.okbIncome(), income, "forced OKB became income by itself");

        vm.prank(operator);
        vm.expectRevert(Fab.AmountAboveLedger.selector);
        fab.withdrawIncome(income + 1);
        vm.prank(operator);
        vm.expectRevert(Fab.AmountAboveLedger.selector);
        fab.withdrawFloat(okbFloat + 1, 0);

        vm.prank(attacker);
        fab.creditStrayOkb();
        assertEq(fab.okbFloat(), okbFloat + 0.5 ether, "forced OKB did not join the float");
        assertEq(fab.okbIncome(), income, "forced OKB reached income");
        _ledgersHold();

        vm.prank(attacker);
        vm.expectRevert(Fab.NothingToMove.selector);
        fab.creditStrayOkb();
    }

    /// M1: none of the five contracts takes a plain OKB transfer, with or without data.
    function test_PlainOkb_IsRefusedByEveryContract() public {
        address[5] memory targets = [address(fab), address(grader), address(book), address(credential), address(treasury)];
        vm.deal(attacker, 10 ether);
        vm.startPrank(attacker);
        for (uint256 i = 0; i < targets.length; ++i) {
            (bool ok,) = targets[i].call{value: 1 ether}("");
            assertFalse(ok, "a plain OKB transfer was taken");
            (ok,) = targets[i].call{value: 1 ether}(hex"deadbeef");
            assertFalse(ok, "OKB with unknown data was taken");
        }
        vm.stopPrank();
        assertEq(attacker.balance, 10 ether, "OKB was kept");
    }

    /// A14, S6 and general standard 1: a token the attacker wrote, swept by rescue, calls back into
    /// every state-changing function the Fab has. Each call is refused by the one reentrancy guard,
    /// whatever else would have refused it later.
    function test_Reentrancy_ATokenCallingBackIsRefusedAtEveryDoor() public {
        _openFreePath(10);
        CallbackToken token = new CallbackToken();
        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory design, bytes memory signature) = _sign(ATTACKER_KEY, Course.NOT, chip);

        bytes[14] memory doors = [
            abi.encodeCall(Fab.tapeOut, (Course.NOT, chip.nl, 1, 1)),
            abi.encodeCall(Fab.tapeOutSponsored, (design, signature, chip.nl)),
            abi.encodeCall(Fab.fundOkbFloat, ()),
            abi.encodeCall(Fab.creditStrayOkb, ()),
            abi.encodeCall(Fab.rescue, (IERC20(address(token)))),
            abi.encodeCall(Fab.setPrice, (1, 0)),
            abi.encodeCall(Fab.setFree, (4, true)),
            abi.encodeCall(Fab.setDailyFreeCap, (1)),
            abi.encodeCall(Fab.setRelay, (address(token))),
            abi.encodeCall(Fab.setMaxBemPerChip, (1)),
            abi.encodeCall(Fab.pause, ()),
            abi.encodeCall(Fab.unpause, ()),
            abi.encodeCall(Fab.withdrawIncome, (0)),
            abi.encodeCall(Fab.withdrawFloat, (0, 0))
        ];
        bytes32 before = _moneyFingerprint();
        vm.deal(address(token), 1 ether);
        for (uint256 i = 0; i < doors.length; ++i) {
            token.load(address(fab), doors[i], i == 0 ? fab.priceOf(Course.NOT) : (i == 2 ? 1 : 0));
            vm.prank(attacker);
            fab.rescue(IERC20(address(token)));
            assertTrue(token.called(), "the token's transfer was not reached");
            assertFalse(token.succeeded(), "a call back into the Fab went through");
            assertEq(_selector(token.answer()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector, "not stopped by the guard");
            assertEq(_moneyFingerprint(), before, "a call back moved something");
        }
        assertEq(fab.relay(), relay, "the relay moved");
    }

    /// S6: parts cannot be pushed into the Fab. A stranger's transfer, single or batch, is refused
    /// by the Fab's hook, and so is every direct call of the hook.
    function test_Hook_PartsCannotBePushedIntoTheFab() public {
        _buyParts(attacker, 0, 5);
        uint256[] memory ids = new uint256[](1);
        uint256[] memory values = new uint256[](1);
        values[0] = 1;

        vm.startPrank(attacker);
        vm.expectRevert();
        IPartsTransfer(address(parts)).safeTransferFrom(attacker, address(fab), 0, 1, "");
        vm.expectRevert();
        IPartsTransfer(address(parts)).safeBatchTransferFrom(attacker, address(fab), ids, values, "");
        vm.expectRevert(Fab.UnexpectedParts.selector);
        fab.onERC1155Received(address(fab), address(0), 0, 1, "");
        vm.stopPrank();

        vm.prank(address(parts));
        vm.expectRevert(Fab.UnexpectedParts.selector);
        fab.onERC1155Received(address(fab), address(0), 0, 1, "");
        assertEq(parts.balanceOf(address(fab), 0), 0, "a part reached the Fab");
        assertEq(parts.balanceOf(attacker, 0), 5, "the attacker still holds its parts");
    }

    /// M2: income and both floats leave only to the payout wallet fixed at deploy, in exactly the
    /// amounts asked for, and income cannot be reached through the float or the float through income.
    function test_Withdraw_EveryCoinGoesToThePayoutWalletOnly() public {
        _pay(victim, Course.NOT, Chips.notGate());
        uint256 income = fab.okbIncome();
        uint256 okbFloat = fab.okbFloat();
        uint256 bemFloat = bem.balanceOf(address(fab));
        uint256 payoutOkb = PAYOUT.balance;
        uint256 payoutBem = bem.balanceOf(PAYOUT);
        uint256 operatorOkb = operator.balance;

        vm.startPrank(operator);
        fab.withdrawIncome(income);
        fab.withdrawFloat(okbFloat / 2, bemFloat / 2);
        vm.stopPrank();

        assertEq(PAYOUT.balance - payoutOkb, income + okbFloat / 2, "OKB to payout");
        assertEq(bem.balanceOf(PAYOUT) - payoutBem, bemFloat / 2, "BEM to payout");
        // Since 18 Nov 2026 the operator is the payout wallet itself, so this only means something
        // while the two differ; the two lines above already pin where every coin went.
        if (operator != PAYOUT) assertEq(operator.balance, operatorOkb, "the operator key received OKB");
        assertEq(fab.okbIncome(), 0, "income ledger");
        assertEq(fab.okbFloat(), okbFloat - okbFloat / 2, "float ledger");
        _ledgersHold();

        vm.prank(operator);
        vm.expectRevert(Fab.AmountAboveLedger.selector);
        fab.withdrawIncome(1);
    }

    /// The sweep for stray tokens never moves BEM, and pointing it at the parts contract or the
    /// circuits contract, even with a stray chip sitting in the Fab, moves nothing.
    function test_Rescue_NeverMovesBemPartsOrChips() public {
        uint256 bemFloat = bem.balanceOf(address(fab));
        vm.startPrank(attacker);
        vm.expectRevert(Fab.BemIsTheFloat.selector);
        fab.rescue(bem);
        vm.expectRevert();
        fab.rescue(IERC20(address(parts)));
        vm.stopPrank();

        uint256 stray = _tapeOutAroundTheFab(attacker, Chips.notGate(), 1);
        vm.prank(attacker);
        circuits.transferFrom(attacker, address(fab), stray);
        vm.prank(attacker);
        vm.expectRevert();
        fab.rescue(IERC20(address(circuits)));
        assertEq(circuits.ownerOf(stray), address(fab), "the stray chip stays where it was sent");
        assertEq(bem.balanceOf(address(fab)), bemFloat, "the BEM float moved");
    }

    /// M6: TapeOut's parts contract is unpublished. If its fee or its part price jumped, the
    /// ceiling the operator set stops the chip before any BEM is approved.
    function test_Fee_AJumpInTapeOutsFeesIsStoppedByTheCeiling() public {
        uint256 price = fab.priceOf(Course.NOT);
        Netlist.Chip memory chip = Chips.notGate();
        uint256 ceiling = fab.maxBemPerChip();
        vm.deal(attacker, price);

        vm.mockCall(address(parts), abi.encodeWithSignature("protocolFee()"), abi.encode(ceiling));
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Fab.BemCostAboveCeiling.selector, ceiling + 1, ceiling));
        fab.tapeOut{value: price}(Course.NOT, chip.nl, 1, 1);
        vm.clearMockedCalls();

        vm.mockCall(address(parts), abi.encodeWithSignature("mintPrice()"), abi.encode(ceiling));
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Fab.BemCostAboveCeiling.selector, ceiling + 1_000_000, ceiling));
        fab.tapeOut{value: price}(Course.NOT, chip.nl, 1, 1);
        vm.clearMockedCalls();
        assertEq(bem.allowance(address(fab), address(parts)), 0, "BEM was approved for a refused chip");
        assertEq(attacker.balance, price, "the learner was charged");
    }

    // ---------------------------------------------------------------- the treasury (M5, T1)

    /// M5: anyone may push the processor's part income on, and it can land in one place only.
    function test_Treasury_AStrangerCanOnlyPushIncomeToThePayoutWallet() public {
        _pay(victim, Course.NOT, Chips.notGate());
        uint256 owed = parts.owed(address(treasury));
        assertGt(owed, 0, "the processor owes the treasury part income");
        deal(address(bem), address(treasury), 77);
        uint256 payoutBem = bem.balanceOf(PAYOUT);
        uint256 attackerBem = bem.balanceOf(attacker);

        vm.prank(attacker);
        uint256 sent = treasury.withdrawIncome();
        assertEq(sent, owed + 77, "amount forwarded");
        assertEq(bem.balanceOf(PAYOUT) - payoutBem, owed + 77, "it reached the payout wallet");
        assertEq(bem.balanceOf(attacker), attackerBem, "the caller gained BEM");
        assertEq(bem.balanceOf(address(treasury)), 0, "nothing left in the treasury");

        vm.startPrank(attacker);
        vm.expectRevert(SilluTreasury.NothingToForward.selector);
        treasury.withdrawIncome();
        vm.expectRevert(SilluTreasury.ProcessorAlreadyCreated.selector);
        treasury.createProcessor();
        vm.stopPrank();
    }

    /// The treasury's sweep, pointed at a token that calls back into each of its three functions.
    function test_Treasury_ATokenCallingBackIsRefused() public {
        CallbackToken token = new CallbackToken();
        bytes[3] memory doors = [
            abi.encodeCall(SilluTreasury.withdrawIncome, ()),
            abi.encodeCall(SilluTreasury.rescue, (bem)),
            abi.encodeCall(SilluTreasury.createProcessor, ())
        ];
        for (uint256 i = 0; i < doors.length; ++i) {
            token.load(address(treasury), doors[i], 0);
            vm.prank(attacker);
            treasury.rescue(IERC20(address(token)));
            assertTrue(token.called(), "the token's transfer was not reached");
            assertFalse(token.succeeded(), "a call back into the treasury went through");
            assertEq(_selector(token.answer()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector, "not stopped by the guard");
        }
    }

    /// T1, carried out with more BEM than exists: an attacker holding the token's entire supply
    /// buys every part it can afford. The supply left is still about 10^24, a learner's next chip
    /// is made as before, and what the attacker paid is owed to the treasury.
    function test_T1_AllBemInExistenceCannotBuyOutTheSupply() public {
        uint256 everything = bem.totalSupply();
        uint256 left = parts.supplyCap() - parts.minted();
        assertGt(left * parts.mintPrice(), everything * 1e9, "the supply costs under a billion times all BEM");

        uint256 amount = (everything - parts.protocolFee()) / parts.mintPrice();
        uint256 owed = parts.owed(address(treasury));
        _buyParts(attacker, 0, amount);
        assertEq(parts.balanceOf(attacker, 0), amount, "the attacker holds the parts");
        assertEq(parts.owed(address(treasury)) - owed, amount * parts.mintPrice(), "and paid Sillu for every one");
        assertGt(parts.supplyCap() - parts.minted(), 999_999e18, "the supply is all but untouched");

        uint256 id = _pay(victim, Course.NOT, Chips.notGate());
        assertEq(grader.passedBy(id), victim, "the next learner's chip is made as before");
    }
}
