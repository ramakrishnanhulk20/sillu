// Not covered here: the relay server (its checks on who is asking are off chain), contract wallets on the free path (refused by design: only a plain signature is accepted), a change in TapeOut's own contracts beyond the mocked answers below, and X Layer's L1 data fee. The Grader's own rules are in test/Grader.fork.t.sol; long random sequences of money moves are in test/FabLedgers.fork.t.sol.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC1155Receiver} from "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {CourseFixture} from "./CourseFixture.sol";
import {Course} from "../script/course/Course.sol";
import {Netlist} from "../script/course/Netlist.sol";
import {Chips} from "../script/course/Chips.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Grader} from "../src/Grader.sol";
import {Fab} from "../src/Fab.sol";
import {ITransistors, ICircuits} from "../src/interfaces/ITapeOut.sol";

interface IERC1155Transfer {
    function safeTransferFrom(address from, address to, uint256 id, uint256 value, bytes calldata data) external;
}

contract StrayToken is ERC20 {
    constructor() ERC20("Stray", "STRAY") {
        _mint(msg.sender, 1000e18);
    }
}

/// A token stranded in the Fab whose transfer calls back into the Fab while the Fab sweeps it.
contract CallbackToken is ERC20 {
    Fab internal immutable fab;

    constructor(Fab fab_) ERC20("Callback", "CALL") {
        fab = fab_;
        _mint(address(fab_), 5e18);
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        fab.fundOkbFloat{value: 1}();
        return super.transfer(to, amount);
    }
}

/// A maker that is a contract and refuses every call made to it, to show that the Fab hands a chip
/// over without calling its maker.
contract ContractMaker {
    function make(Fab fab, uint256 lessonId, bytes calldata netlist, uint32 nIn, uint32 nOut)
        external
        payable
        returns (uint256)
    {
        return fab.tapeOut{value: msg.value}(lessonId, netlist, nIn, nOut);
    }

    fallback() external {
        revert("the Fab called its maker");
    }
}

contract FabForkTest is CourseFixture {
    using Netlist for Netlist.Chip;

    uint256 internal constant LEARNER_KEY = 0xA11CE;
    uint256 internal constant OTHER_KEY = 0xB0B;
    address internal learner;
    address internal other;
    uint256 internal unit;
    uint256 internal protocolFee;

    event ChipTapedOut(
        address indexed maker,
        uint256 indexed lessonId,
        uint256 indexed circuitId,
        bool sponsored,
        uint256 nandParts,
        uint256 latchParts
    );

    function setUp() public {
        _setUpCourse();
        _addLessons(Course.XOR);
        learner = vm.addr(LEARNER_KEY);
        other = vm.addr(OTHER_KEY);
        unit = parts.mintPrice();
        protocolFee = parts.protocolFee();
    }

    /// Two NANDs in a row give the input back: a chip that tapes out and fails the NOT lesson.
    function _buffer() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(1);
        c.inv(c.inv(c.pin(0)));
    }

    // ---------------------------------------------------------------- wiring (O1)

    function test_Wiring_IsFixedAndPointsAtTheSilluProcessor() public view {
        assertEq(address(fab.circuits()), address(circuits), "circuits");
        assertEq(address(fab.parts()), address(parts), "parts");
        assertEq(address(fab.bem()), address(bem), "BEM");
        assertEq(address(fab.book()), address(book), "book");
        assertEq(address(fab.grader()), address(grader), "grader");
        assertEq(fab.payout(), payout, "payout");
        assertEq(fab.owner(), operator, "operator");
        assertEq(fab.freeTriesPerLesson(), FREE_TRIES, "free tries");
        assertEq(grader.fab(), address(fab), "the Grader names this Fab");
        assertEq(address(grader.circuits()), address(circuits), "the Grader grades the same processor");
        assertEq(credential.grader(), address(grader), "the Credential names this Grader");
    }

    function test_Constructor_RefusesAGraderThatNamesAnotherFab() public {
        vm.expectRevert(Fab.WiringMismatch.selector);
        new Fab(circuits, book, grader, payout, operator, FREE_TRIES);
    }

    function test_Constructor_RefusesZeroAddresses() public {
        vm.expectRevert(Fab.ZeroAddress.selector);
        this.newFab(ICircuits(address(0)), book, payout, FREE_TRIES);
        vm.expectRevert(Fab.ZeroAddress.selector);
        this.newFab(circuits, LessonBook(address(0)), payout, FREE_TRIES);
        vm.expectRevert(Fab.ZeroAddress.selector);
        this.newFab(circuits, book, address(0), FREE_TRIES);
    }

    /// Deploys a Fab from an outside call. With forge's dynamic test linking a `new` inside a test is
    /// a cheatcode, and an expected revert on a cheatcode ends the whole test as if it had passed.
    function newFab(ICircuits circuits_, LessonBook book_, address payout_, uint256 freeTries)
        external
        returns (Fab)
    {
        return new Fab(circuits_, book_, grader, payout_, operator, freeTries);
    }

    /// Invariant S7: no Fab can be deployed with no free tries or an unbounded number of them.
    function test_Constructor_FreeTriesRunFromOneToTheCap() public {
        assertEq(fab.MAX_FREE_TRIES(), 10, "the cap");
        vm.expectRevert(abi.encodeWithSelector(Fab.BadFreeTries.selector, 0));
        this.newFab(circuits, book, payout, 0);
        vm.expectRevert(abi.encodeWithSelector(Fab.BadFreeTries.selector, 11));
        this.newFab(circuits, book, payout, 11);

        assertEq(_deployCourse(address(this), circuits, payout, operator, 1).fab.freeTriesPerLesson(), 1, "one try");
        assertEq(_deployCourse(address(this), circuits, payout, operator, 10).fab.freeTriesPerLesson(), 10, "ten tries");
    }

    function test_SafeDefaults_AFreshFabSpendsNothing() public {
        Deployed memory d = _deployCourse(address(this), circuits, payout, operator, FREE_TRIES);
        assertEq(d.fab.relay(), address(0), "no relay");
        assertEq(d.fab.dailyFreeCap(), 0, "no free chips");
        assertEq(d.fab.maxBemPerChip(), 0, "no BEM may be spent");
        assertEq(d.fab.priceOf(1), 0, "nothing for sale");
    }

    function test_RenounceOwnership_IsDisabled() public {
        vm.prank(operator);
        vm.expectRevert(Fab.RenounceDisabled.selector);
        fab.renounceOwnership();
    }

    // ---------------------------------------------------------------- paid path

    function test_TapeOut_MakesHandsOverAndGradesInOneTransaction() public {
        Netlist.Chip memory chip = Chips.notGate();
        uint256 bemBefore = bem.balanceOf(address(fab));
        uint256 okbBefore = address(fab).balance;
        uint256 id = circuits.nextId() + 1;

        vm.deal(learner, PRICE);
        vm.expectEmit(address(fab));
        emit ChipTapedOut(learner, Course.NOT, id, false, 1, 0);
        vm.prank(learner);
        uint256 made = fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);

        assertEq(made, id, "the chip the tape-out returned");
        assertEq(circuits.ownerOf(id), learner, "S5: the chip is in its maker's wallet");
        assertEq(fab.makerOf(id), learner, "G8: the caller is the maker");
        assertEq(fab.lessonOf(id), Course.NOT, "lesson recorded");
        assertEq(circuits.netlist(id), chip.nl, "the bytes sent are the bytes taped out");
        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "graded in the same transaction");
        assertEq(credential.ownerOf(credential.tokenOf(learner, Course.NOT)), learner, "credential issued");

        assertEq(learner.balance, 0, "learner paid the price and nothing else");
        assertEq(fab.okbIncome(), PRICE - tapeoutFee, "P2: the price less TapeOut's fee is income");
        assertEq(address(fab).balance - okbBefore, PRICE - tapeoutFee, "P2: exactly the fee left for TapeOut");
        assertEq(bemBefore - bem.balanceOf(address(fab)), unit + protocolFee, "S4: exact BEM cost from the float");
        assertEq(bem.allowance(address(fab), address(parts)), 0, "S4: no allowance left behind");
        assertEq(parts.balanceOf(address(fab), 0), 0, "S4: no NAND parts left");
        assertEq(parts.balanceOf(address(fab), 1), 0, "S4: no LATCH parts left");
    }

    /// Invariant P1: any amount but the price reverts.
    function testFuzz_TapeOut_TakesExactlyThePrice(uint256 sent) public {
        sent = bound(sent, 0, 1 ether);
        vm.assume(sent != PRICE);
        Netlist.Chip memory chip = Chips.notGate();
        vm.deal(learner, sent);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.WrongPrice.selector, PRICE, sent));
        fab.tapeOut{value: sent}(Course.NOT, chip.nl, 1, 1);
    }

    /// Invariant P1: a price that moved between quote and send costs the learner nothing.
    function test_TapeOut_APriceChangeBetweenQuoteAndSendCostsNothing() public {
        Netlist.Chip memory chip = Chips.notGate();
        uint256 quoted = fab.priceOf(Course.NOT);
        vm.prank(operator);
        fab.setPrice(Course.NOT, quoted + 1);

        vm.deal(learner, quoted);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.WrongPrice.selector, quoted + 1, quoted));
        fab.tapeOut{value: quoted}(Course.NOT, chip.nl, 1, 1);
        assertEq(learner.balance, quoted, "nothing was taken");
    }

    function test_TapeOut_RefusesALessonThatIsNotForSale() public {
        Netlist.Chip memory chip = Chips.notGate();
        vm.prank(operator);
        fab.setPrice(Course.NOT, 0);
        vm.expectRevert(abi.encodeWithSelector(Fab.NotForSale.selector, Course.NOT));
        fab.tapeOut(Course.NOT, chip.nl, 1, 1);

        vm.expectRevert(abi.encodeWithSelector(Fab.NotForSale.selector, 99));
        fab.tapeOut(99, chip.nl, 1, 1);
    }

    /// Invariant P2: TapeOut's fee is read at the moment of the call, and a price that no longer
    /// covers it is refused, so the float never tops up a paid chip.
    function test_TapeOut_RefusesAPriceThatNoLongerCoversTapeOutsFee() public {
        Netlist.Chip memory chip = Chips.notGate();
        vm.mockCall(address(circuits), abi.encodeWithSelector(ICircuits.TAPEOUT_FEE.selector), abi.encode(PRICE + 1));
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.PriceBelowTapeOutFee.selector, PRICE, PRICE + 1));
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
    }

    /// Invariant S3: a chip that cannot be accepted is refused before anything is bought.
    function test_TapeOut_RefusesBeforeBuyingAnything() public {
        Netlist.Chip memory chip = Chips.notGate();
        vm.deal(learner, 10 * PRICE);
        vm.startPrank(learner);
        vm.expectCall(address(parts), abi.encodeWithSelector(ITransistors.mint.selector), 0);
        vm.expectCall(address(circuits), abi.encodeWithSelector(ICircuits.tapeout.selector), 0);

        vm.expectRevert(Fab.PinMismatch.selector);
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 2, 1);
        vm.expectRevert(Fab.PinMismatch.selector);
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 2);

        bytes memory long = new bytes(57);
        vm.expectRevert(abi.encodeWithSelector(Fab.NetlistTooLong.selector, 57, 56));
        fab.tapeOut{value: PRICE}(Course.NOT, long, 1, 1);

        // Nine LATCH records are 36 bytes, inside the length limit and over the parts limit of 8.
        bytes memory nineLatches = new bytes(36);
        for (uint256 i = 0; i < 9; ++i) {
            nineLatches[4 * i] = 0x01;
        }
        vm.expectRevert(abi.encodeWithSelector(Fab.TooManyParts.selector, 9, 8));
        fab.tapeOut{value: PRICE}(Course.NOT, nineLatches, 1, 1);
        vm.stopPrank();

        vm.prank(operator);
        book.retire(Course.NOT);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.LessonRetired.selector, Course.NOT));
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
        assertEq(learner.balance, 10 * PRICE, "nothing was charged");
    }

    /// Invariant P3: a float that cannot cover the chip reverts before anything is spent.
    function test_TapeOut_RevertsWhenTheBemFloatCannotCoverTheChip() public {
        Netlist.Chip memory chip = Chips.notGate();
        uint256 cost = unit + protocolFee;
        deal(address(bem), address(fab), cost - 1);
        vm.deal(learner, PRICE);
        vm.expectCall(address(parts), abi.encodeWithSelector(ITransistors.mint.selector), 0);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.BemFloatTooLow.selector, cost, cost - 1));
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
        assertEq(learner.balance, PRICE, "nothing was charged");
        assertEq(fab.okbIncome(), 0, "no income recorded");
    }

    function test_TapeOut_SpendsTheBemFloatToItsLastUnit() public {
        deal(address(bem), address(fab), unit + protocolFee);
        _pay(learner, Course.NOT, Chips.notGate());
        assertEq(bem.balanceOf(address(fab)), 0, "the float covered the chip exactly");
    }

    /// Invariant M6: a chip whose BEM cost is above the operator's ceiling is refused.
    function test_TapeOut_RefusesABemCostAboveTheCeiling() public {
        Netlist.Chip memory chip = Chips.notGate();
        uint256 cost = unit + protocolFee;
        vm.prank(operator);
        fab.setMaxBemPerChip(cost - 1);
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.BemCostAboveCeiling.selector, cost, cost - 1));
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);

        vm.prank(operator);
        fab.setMaxBemPerChip(cost);
        vm.prank(learner);
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
    }

    /// Invariant M6: the fee is read from the processor in the call. If TapeOut's fee jumped, the
    /// ceiling stops the chip.
    function test_TapeOut_AFeeThatJumpsIsStoppedByTheCeiling() public {
        Netlist.Chip memory chip = Chips.notGate();
        vm.mockCall(address(parts), abi.encodeWithSelector(ITransistors.protocolFee.selector), abi.encode(1e8));
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.BemCostAboveCeiling.selector, 1e8 + unit, BEM_CEILING));
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
    }

    /// Invariant S4: the Fab pays exactly the cost it read. If the processor takes a different sum
    /// than it reports, the call reverts.
    function test_TapeOut_RevertsWhenTheProcessorTakesADifferentSumThanItReports() public {
        Netlist.Chip memory chip = Chips.notGate();
        vm.mockCall(address(parts), abi.encodeWithSelector(ITransistors.mintPrice.selector), abi.encode(unit + 5));
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.BemCostMismatch.selector, unit + 5 + protocolFee, unit + protocolFee));
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
    }

    /// Invariant S4: one purchase per kind of part, each for exactly the count the chip burns.
    function test_TapeOut_BuysExactlyThePartsOfEachKindTheChipBurns() public {
        uint256 lessonId = _addStandalone(Course.MEMORY_BIT);
        Netlist.Chip memory chip = Chips.memoryBit();
        uint256 bemBefore = bem.balanceOf(address(fab));

        vm.expectCall(address(parts), abi.encodeCall(ITransistors.mint, (0, 6)), 1);
        vm.expectCall(address(parts), abi.encodeCall(ITransistors.mint, (1, 1)), 1);
        uint256 id = _pay(learner, lessonId, chip);

        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "memory bit passes");
        assertEq(bemBefore - bem.balanceOf(address(fab)), 7 * unit + 2 * protocolFee, "two purchases, two fees");
        assertEq(parts.balanceOf(address(fab), 0) + parts.balanceOf(address(fab), 1), 0, "no parts left");
        assertEq(bem.allowance(address(fab), address(parts)), 0, "no allowance left");
    }

    /// A chip made only of reused chips burns no parts, so no BEM leaves the float.
    function test_TapeOut_AChipOfReusedChipsBuysNothing() public {
        uint256 bitLesson = _addStandalone(Course.MEMORY_BIT);
        uint256 registerLesson = _addStandalone(Course.REGISTER4);
        uint256 bit = _pay(learner, bitLesson, Chips.memoryBit());
        uint256 bemBefore = bem.balanceOf(address(fab));

        vm.expectCall(address(parts), abi.encodeWithSelector(ITransistors.mint.selector), 0);
        uint256 id = _pay(learner, registerLesson, Chips.register4(address(circuits), bit));

        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "register passes");
        assertEq(bem.balanceOf(address(fab)), bemBefore, "no BEM spent");
    }

    /// Invariant S4, and liveness: a part that reached the Fab some other way does not stop tape-outs,
    /// and is neither spent nor counted. The part is written into the real parts contract's storage.
    function test_TapeOut_AStrayPartInTheFabDoesNotBlockTapeOuts() public {
        dealERC1155(address(parts), address(fab), 0, 1);
        assertEq(parts.balanceOf(address(fab), 0), 1, "a stray NAND part sits in the Fab");

        uint256 id = _pay(learner, Course.NOT, Chips.notGate());
        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "the tape-out went ahead");
        assertEq(parts.balanceOf(address(fab), 0), 1, "the stray part is still there, and nothing else");
    }

    /// Invariant S4: a parts count that disagrees with TapeOut's own makes the call revert. The
    /// balance is mocked to read 0 before the purchase and 1 after the tape-out, as if one part
    /// bought had not been burned; the reverse, a part burned that was not bought, reverts too.
    function test_TapeOut_RevertsIfAPartBoughtIsNotBurned() public {
        Netlist.Chip memory chip = Chips.notGate();
        bytes memory balanceCall = abi.encodeCall(ITransistors.balanceOf, (address(fab), 0));
        bytes[] memory reads = new bytes[](2);
        reads[0] = abi.encode(uint256(0));
        reads[1] = abi.encode(uint256(1));
        vm.mockCalls(address(parts), balanceCall, reads);
        vm.deal(learner, 2 * PRICE);
        vm.prank(learner);
        vm.expectRevert(Fab.PartsNotBurned.selector);
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);

        vm.clearMockedCalls();
        reads[0] = abi.encode(uint256(1));
        reads[1] = abi.encode(uint256(0));
        vm.mockCalls(address(parts), balanceCall, reads);
        vm.prank(learner);
        vm.expectRevert(Fab.PartsNotBurned.selector);
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
    }

    /// Invariant S5: the chip recorded is the one this tape-out returned, held by the Fab.
    function test_TapeOut_RevertsIfTheReturnedChipIsNotTheFabs() public {
        Netlist.Chip memory chip = Chips.notGate();
        uint256 id = circuits.nextId() + 1;
        vm.mockCall(address(circuits), abi.encodeCall(ICircuits.ownerOf, (id)), abi.encode(stranger));
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.ChipNotReceived.selector, id));
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
    }

    /// When the Grader refuses a chip the whole tape-out is undone: no chip, no charge, no spend.
    function test_TapeOut_AGraderRefusalUndoesEverything() public {
        Netlist.Chip memory chip = Chips.andGate();
        uint256 lastChip = circuits.nextId();
        uint256 bemBefore = bem.balanceOf(address(fab));
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.MissingRequiredLesson.selector, Course.NOT));
        fab.tapeOut{value: PRICE}(Course.AND, chip.nl, 2, 1);

        assertEq(circuits.nextId(), lastChip, "no chip was made");
        assertEq(learner.balance, PRICE, "no charge");
        assertEq(bem.balanceOf(address(fab)), bemBefore, "no BEM spent");
        assertEq(fab.okbIncome(), 0, "no income");
    }

    /// A netlist TapeOut itself refuses (it reads a signal that does not exist yet) costs nothing.
    function test_TapeOut_ANetlistTapeOutRefusesUndoesEverything() public {
        bytes memory bad = hex"00000009000002";
        uint256 bemBefore = bem.balanceOf(address(fab));
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(bytes("NAND: future signal"));
        fab.tapeOut{value: PRICE}(Course.NOT, bad, 1, 1);
        assertEq(learner.balance, PRICE, "no charge");
        assertEq(bem.balanceOf(address(fab)), bemBefore, "no BEM spent");
    }

    /// Invariant G11: a try costs something even when the chip is wrong.
    function test_TapeOut_AWrongChipIsMadePaidForAndFailed() public {
        uint256 id = _pay(learner, Course.NOT, _buffer());
        assertEq(uint8(_status(id)), uint8(Grader.Status.Failed), "wrong chip fails");
        assertEq(circuits.ownerOf(id), learner, "the learner still owns the chip they made");
        assertEq(fab.okbIncome(), PRICE - tapeoutFee, "the try was paid for");
        assertEq(credential.tokenOf(learner, Course.NOT), 0, "no credential");
    }

    /// Invariant S6: no code of the maker's runs, even when the maker is a contract.
    function test_TapeOut_CallsNothingOnAContractMaker() public {
        ContractMaker maker = new ContractMaker();
        Netlist.Chip memory chip = Chips.notGate();
        uint256 id = maker.make{value: PRICE}(fab, Course.NOT, chip.nl, 1, 1);
        assertEq(circuits.ownerOf(id), address(maker), "chip handed to the contract");
        assertEq(fab.makerOf(id), address(maker), "the calling contract is the maker");
        assertEq(credential.ownerOf(credential.tokenOf(address(maker), Course.NOT)), address(maker), "credential too");
    }

    function test_TapeOut_StopsWhilePaused() public {
        Netlist.Chip memory chip = Chips.notGate();
        vm.prank(operator);
        fab.pause();
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);

        vm.prank(operator);
        fab.unpause();
        vm.prank(learner);
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
    }

    /// Invariant S5: if the chip is not in its maker's wallet after the hand-over, nothing happens.
    function test_TapeOut_RevertsIfTheChipDoesNotReachItsMaker() public {
        Netlist.Chip memory chip = Chips.notGate();
        uint256 id = circuits.nextId() + 1;
        // A processor whose transfer does nothing.
        vm.mockCall(address(circuits), abi.encodeWithSelector(ICircuits.transferFrom.selector), "");
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Fab.ChipNotDelivered.selector, id));
        fab.tapeOut{value: PRICE}(Course.NOT, chip.nl, 1, 1);
    }

    /// Invariant S4: a chip whose own parts are all memory buys LATCH parts only, for one fee.
    function test_TapeOut_AChipOfOnlyMemoryPartsBuysOnlyThose() public {
        // A one-beat delay: the output is what the input was a beat ago.
        (LessonBook.Lesson memory l,) = Course.lesson(Course.MEMORY_BIT);
        l.nIn = 1;
        l.beats = 4;
        vm.startPrank(operator);
        uint256 lessonId = book.addLesson("Delay", l, hex"0100000101000101", new uint256[](0));
        fab.setPrice(lessonId, PRICE);
        vm.stopPrank();

        Netlist.Chip memory chip = Netlist.start(1);
        (, uint256 pos) = chip.latch();
        chip.drive(pos, chip.pin(0));
        uint256 bemBefore = bem.balanceOf(address(fab));

        vm.expectCall(address(parts), abi.encodeCall(ITransistors.mint, (1, 1)), 1);
        vm.expectCall(address(parts), abi.encodeWithSelector(ITransistors.mint.selector, uint256(0)), 0);
        uint256 id = _pay(learner, lessonId, chip);

        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "the delay passes its four beats");
        assertEq(bemBefore - bem.balanceOf(address(fab)), unit + protocolFee, "one purchase, one fee");
    }

    // ---------------------------------------------------------------- free path

    function test_Sponsored_ALearnerWithNoCoinGetsAChipAndTheFloatPays() public {
        Netlist.Chip memory chip = Chips.notGate();
        uint256 floatBefore = fab.okbFloat();
        uint256 bemBefore = bem.balanceOf(address(fab));
        uint256 id = circuits.nextId() + 1;
        assertEq(learner.balance, 0, "learner holds no OKB");
        assertEq(bem.balanceOf(learner), 0, "learner holds no BEM");

        vm.expectEmit(address(fab));
        emit ChipTapedOut(learner, Course.NOT, id, true, 1, 0);
        assertEq(_sponsor(LEARNER_KEY, Course.NOT, chip), id, "chip id");

        assertEq(circuits.ownerOf(id), learner, "S5: chip is in the signer's wallet");
        assertEq(fab.makerOf(id), learner, "G8: the signer is the maker, not the relay");
        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "graded in the same transaction");
        assertEq(credential.ownerOf(credential.tokenOf(learner, Course.NOT)), learner, "credential to the signer");
        assertEq(floatBefore - fab.okbFloat(), tapeoutFee, "the OKB float paid the tape-out fee");
        assertEq(bemBefore - bem.balanceOf(address(fab)), unit + protocolFee, "the BEM float paid the parts");
        assertEq(fab.okbIncome(), 0, "a free chip earns nothing");
        assertEq(fab.freeTriesUsed(learner, Course.NOT), 1, "one try used, so the next signature carries nonce 1");
        assertEq(fab.freeChipsToday(), 1, "counted against the daily cap");
    }

    /// Invariant S2: only the relay can spend the float, so its identity checks cannot be skipped.
    function testFuzz_Sponsored_OnlyTheRelay(address caller) public {
        vm.assume(caller != relay);
        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, chip);
        vm.prank(caller);
        vm.expectRevert(Fab.OnlyRelay.selector);
        fab.tapeOutSponsored(design, signature, chip.nl);
    }

    /// Invariant S2: only lessons marked free.
    function test_Sponsored_OnlyLessonsMarkedFree() public {
        Netlist.Chip memory chip = Chips.xorGate();
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.XOR, chip);
        vm.prank(relay);
        vm.expectRevert(abi.encodeWithSelector(Fab.LessonNotFree.selector, Course.XOR));
        fab.tapeOutSponsored(design, signature, chip.nl);
    }

    /// Invariant S1: a signature spends once. Its nonce is the try count the accepted chip moved
    /// on, so the same signature sent again is stale.
    function test_Sponsored_ASignatureSpendsOnce() public {
        Netlist.Chip memory chip = _buffer();
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, chip);
        vm.startPrank(relay);
        fab.tapeOutSponsored(design, signature, chip.nl);
        vm.expectRevert(abi.encodeWithSelector(Fab.StaleSignature.selector, 1, 0));
        fab.tapeOutSponsored(design, signature, chip.nl);
        vm.stopPrank();
        assertEq(fab.freeTriesUsed(learner, Course.NOT), 1, "the replay used no try");
    }

    /// Invariant S1: a learner who signed two designs for the same try, say after changing their
    /// mind, spends one of them. Once either is accepted the other is dead, deadline or not.
    function test_Sponsored_TwoSignaturesForOneTryOnlyOneSpends() public {
        Netlist.Chip memory before = _buffer();
        Netlist.Chip memory changed = Chips.notGate();
        (Fab.Design memory first, bytes memory firstSignature) = _sign(LEARNER_KEY, Course.NOT, before);
        (Fab.Design memory second, bytes memory secondSignature) = _sign(LEARNER_KEY, Course.NOT, changed);
        assertEq(first.nonce, second.nonce, "both signed for the same try");

        vm.startPrank(relay);
        fab.tapeOutSponsored(first, firstSignature, before.nl);
        vm.expectRevert(abi.encodeWithSelector(Fab.StaleSignature.selector, 1, 0));
        fab.tapeOutSponsored(second, secondSignature, changed.nl);
        vm.stopPrank();
        assertLe(block.timestamp, second.deadline, "the second died before its deadline");
        assertEq(fab.freeTriesUsed(learner, Course.NOT), 1, "one try spent");
    }

    /// Invariants S1 and S7: the nonce a signature must carry is the try count, so the two move
    /// together. A signature for any try but the next one is refused.
    function test_Sponsored_TheTryCountAndTheNonceStayInStep() public {
        Netlist.Chip memory wrong = _buffer();
        for (uint256 i = 0; i < FREE_TRIES; ++i) {
            assertEq(fab.freeTriesUsed(learner, Course.NOT), i, "tries used before this one");
            (Fab.Design memory ahead, bytes memory aheadSignature) = _sign(LEARNER_KEY, Course.NOT, wrong, i + 1);
            vm.prank(relay);
            vm.expectRevert(abi.encodeWithSelector(Fab.StaleSignature.selector, i, i + 1));
            fab.tapeOutSponsored(ahead, aheadSignature, wrong.nl);

            (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, wrong, i);
            vm.prank(relay);
            fab.tapeOutSponsored(design, signature, wrong.nl);
        }
        assertEq(fab.freeTriesUsed(learner, Course.NOT), FREE_TRIES, "every try used, one nonce each");
        assertEq(fab.freeTriesLeft(learner, Course.NOT), 0, "none left");
    }

    /// Invariant S1: a signature fails after its deadline, and is good up to it.
    function test_Sponsored_FailsAfterTheDeadline() public {
        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, chip);
        vm.warp(design.deadline + 1);
        vm.prank(relay);
        vm.expectRevert(abi.encodeWithSelector(Fab.SignatureExpired.selector, design.deadline));
        fab.tapeOutSponsored(design, signature, chip.nl);

        vm.warp(design.deadline);
        vm.prank(relay);
        fab.tapeOutSponsored(design, signature, chip.nl);
    }

    /// Invariant S1: the bytes taped out are the bytes the learner hashed and signed.
    function test_Sponsored_TheNetlistMustBeTheOneSigned() public {
        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, chip);
        vm.prank(relay);
        vm.expectRevert(Fab.NetlistHashMismatch.selector);
        fab.tapeOutSponsored(design, signature, _buffer().nl);
    }

    /// Invariant S1: every field is covered by the signature. Changing any one of them after
    /// signing makes the signature someone else's.
    function test_Sponsored_ChangingAnySignedFieldBreaksTheSignature() public {
        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory signed, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, chip);
        vm.startPrank(relay);
        for (uint256 field = 0; field < 6; ++field) {
            Fab.Design memory d = Fab.Design(
                signed.learner, signed.lessonId, signed.netlistHash, signed.nIn, signed.nOut, signed.nonce, signed.deadline
            );
            if (field == 0) d.learner = other;
            if (field == 1) d.lessonId = Course.AND;
            if (field == 2) d.nIn = 2;
            if (field == 3) d.nOut = 2;
            if (field == 4) d.nonce = 2;
            if (field == 5) d.deadline = signed.deadline + 1;
            (bool ok, bytes memory reason) =
                address(fab).call(abi.encodeCall(Fab.tapeOutSponsored, (d, signature, chip.nl)));
            assertFalse(ok, "a changed design was accepted");
            assertEq(bytes4(reason), Fab.WrongSigner.selector, "refused for a reason other than the signer");
        }
        vm.stopPrank();
    }

    /// Invariant G8: the relay cannot attribute a chip to an address that did not sign for it.
    function test_Sponsored_TheRelayCannotNameAMaker() public {
        Netlist.Chip memory chip = Chips.notGate();
        uint256 relayKey = 0x5E1A7;
        vm.prank(operator);
        fab.setRelay(vm.addr(relayKey));

        // The relay signs a design itself and names the learner as its maker.
        (Fab.Design memory design,) = _sign(LEARNER_KEY, Course.NOT, chip);
        bytes memory forged = _signature(relayKey, design);
        vm.prank(vm.addr(relayKey));
        vm.expectRevert(abi.encodeWithSelector(Fab.WrongSigner.selector, vm.addr(relayKey)));
        fab.tapeOutSponsored(design, forged, chip.nl);
    }

    /// Invariant S1: the signature is bound to chain 196 and to this Fab.
    function test_Sponsored_TheSignatureIsBoundToThisChainAndThisFab() public {
        (, string memory name, string memory version, uint256 chainId, address verifyingContract,,) =
            fab.eip712Domain();
        assertEq(name, "Sillu Fab", "domain name");
        assertEq(version, "1", "domain version");
        assertEq(chainId, 196, "X Layer mainnet");
        assertEq(verifyingContract, address(fab), "this Fab");

        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, chip);

        // The same signature, shown to a second Fab on the same chain.
        Deployed memory d = _deployCourse(address(this), circuits, payout, operator, FREE_TRIES);
        vm.startPrank(operator);
        d.fab.setRelay(relay);
        d.fab.setDailyFreeCap(1);
        d.book.addLesson("NOT gate", book.lesson(Course.NOT), book.rowsOf(Course.NOT), new uint256[](0));
        d.fab.setFree(1, true);
        vm.stopPrank();
        vm.prank(relay);
        (bool ok, bytes memory reason) =
            address(d.fab).call(abi.encodeCall(Fab.tapeOutSponsored, (design, signature, chip.nl)));
        assertFalse(ok, "another Fab accepted the signature");
        assertEq(bytes4(reason), Fab.WrongSigner.selector, "another Fab: wrong reason");

        // The same signature, shown to this Fab on another chain.
        vm.chainId(1);
        vm.prank(relay);
        (ok, reason) = address(fab).call(abi.encodeCall(Fab.tapeOutSponsored, (design, signature, chip.nl)));
        assertFalse(ok, "another chain accepted the signature");
        assertEq(bytes4(reason), Fab.WrongSigner.selector, "another chain: wrong reason");
    }

    /// Invariant S1: malleable and short signatures are refused.
    function test_Sponsored_RefusesMalleableAndShortSignatures() public {
        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory design,) = _sign(LEARNER_KEY, Course.NOT, chip);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(LEARNER_KEY, fab.designDigest(design));

        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 flipped = bytes32(n - uint256(s));
        vm.startPrank(relay);
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureS.selector, flipped));
        fab.tapeOutSponsored(design, abi.encodePacked(r, flipped, v == 27 ? uint8(28) : uint8(27)), chip.nl);

        bytes32 vs = bytes32((uint256(v - 27) << 255) | uint256(s));
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 64));
        fab.tapeOutSponsored(design, abi.encodePacked(r, vs), chip.nl);

        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 0));
        fab.tapeOutSponsored(design, "", chip.nl);
        vm.stopPrank();
    }

    /// Invariant S7: a fixed number of free tries per lesson, and none unlimited.
    function test_Sponsored_EachLearnerGetsAFixedNumberOfTriesPerLesson() public {
        Netlist.Chip memory wrong = _buffer();
        assertEq(fab.freeTriesLeft(learner, Course.NOT), FREE_TRIES, "all tries to start");
        for (uint256 i = 0; i < FREE_TRIES; ++i) {
            uint256 id = _sponsor(LEARNER_KEY, Course.NOT, wrong);
            assertEq(uint8(_status(id)), uint8(Grader.Status.Failed), "wrong chip fails");
        }
        assertEq(fab.freeTriesLeft(learner, Course.NOT), 0, "none left");

        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, Chips.notGate());
        vm.prank(relay);
        vm.expectRevert(abi.encodeWithSelector(Fab.NoFreeTriesLeft.selector, Course.NOT));
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);

        assertEq(fab.freeTriesLeft(other, Course.NOT), FREE_TRIES, "another learner has their own tries");
        _sponsor(OTHER_KEY, Course.NOT, Chips.notGate());

        // The paid door stays open to a learner who has used up the free one.
        uint256 paid = _pay(learner, Course.NOT, Chips.notGate());
        assertEq(uint8(_status(paid)), uint8(Grader.Status.Passed), "paid try passes");
    }

    /// Invariant S7: tries are counted per lesson, and a lesson already passed gives no more.
    function test_Sponsored_NoFreeTriesForALessonAlreadyPassed() public {
        _sponsor(LEARNER_KEY, Course.NOT, Chips.notGate());
        assertEq(fab.freeTriesLeft(learner, Course.NOT), 0, "passed: nothing left to give");
        assertEq(fab.freeTriesLeft(learner, Course.AND), FREE_TRIES, "the next lesson has its own tries");
        assertEq(fab.freeTriesLeft(learner, Course.XOR), 0, "a paid lesson has none");

        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, Chips.notGate());
        vm.prank(relay);
        vm.expectRevert(abi.encodeWithSelector(Fab.AlreadyPassed.selector, Course.NOT));
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);

        uint256 id = _sponsor(LEARNER_KEY, Course.AND, Chips.andGate());
        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "second free lesson");
    }

    /// Invariant S2: a swarm of wallets, or a stolen relay key, gets at most one day's cap.
    function test_Sponsored_TheDailyCapHoldsAcrossAllLearners() public {
        vm.prank(operator);
        fab.setDailyFreeCap(2);
        vm.warp((block.timestamp / 1 days + 1) * 1 days + 100);

        _sponsor(0x101, Course.NOT, Chips.notGate());
        _sponsor(0x102, Course.NOT, Chips.notGate());
        (Fab.Design memory design, bytes memory signature) = _sign(0x103, Course.NOT, Chips.notGate());
        vm.prank(relay);
        vm.expectRevert(Fab.DailyFreeCapReached.selector);
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);

        // The last second of the same day is still capped; the next second is a new day.
        vm.warp(block.timestamp + 1 days - 101);
        (design, signature) = _sign(0x103, Course.NOT, Chips.notGate());
        vm.prank(relay);
        vm.expectRevert(Fab.DailyFreeCapReached.selector);
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);

        vm.warp(block.timestamp + 1);
        vm.prank(relay);
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);
        assertEq(fab.freeChipsToday(), 1, "a new day starts the count again");
    }

    function test_Sponsored_ACapOfZeroClosesTheFreePath() public {
        vm.prank(operator);
        fab.setDailyFreeCap(0);
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, Chips.notGate());
        vm.prank(relay);
        vm.expectRevert(Fab.DailyFreeCapReached.selector);
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);
    }

    /// Invariant P3: an OKB float that cannot cover the tape-out fee reverts before anything is spent.
    function test_Sponsored_RevertsWhenTheOkbFloatCannotCoverTheFee() public {
        vm.startPrank(operator);
        fab.withdrawFloat(fab.okbFloat() - tapeoutFee + 1, 0);
        vm.stopPrank();
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, Chips.notGate());
        vm.expectCall(address(parts), abi.encodeWithSelector(ITransistors.mint.selector), 0);
        vm.prank(relay);
        vm.expectRevert(abi.encodeWithSelector(Fab.OkbFloatTooLow.selector, tapeoutFee, tapeoutFee - 1));
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);
    }

    /// Income is never spent as float: with an empty float, a free chip fails however much income sits there.
    function test_Sponsored_NeverSpendsIncome() public {
        _pay(other, Course.NOT, Chips.notGate());
        vm.startPrank(operator);
        fab.withdrawFloat(fab.okbFloat(), 0);
        vm.stopPrank();
        assertGt(fab.okbIncome(), tapeoutFee, "income alone would cover the fee");

        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, Chips.notGate());
        vm.prank(relay);
        vm.expectRevert(abi.encodeWithSelector(Fab.OkbFloatTooLow.selector, tapeoutFee, 0));
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);
    }

    function test_Sponsored_StopsWhilePaused() public {
        vm.prank(operator);
        fab.pause();
        (Fab.Design memory design, bytes memory signature) = _sign(LEARNER_KEY, Course.NOT, Chips.notGate());
        vm.prank(relay);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        fab.tapeOutSponsored(design, signature, Chips.notGate().nl);
    }

    // ---------------------------------------------------------------- parts hook (S6)

    function test_Hook_RefusesPartsFromAStranger() public {
        _buyParts(stranger, parts, 0, 5);
        vm.prank(stranger);
        vm.expectRevert();
        IERC1155Transfer(address(parts)).safeTransferFrom(stranger, address(fab), 0, 5, "");
        assertEq(parts.balanceOf(address(fab), 0), 0, "the Fab holds no parts");
    }

    function test_Hook_RefusesEveryCallOutsideAPurchase() public {
        vm.expectRevert(Fab.UnexpectedParts.selector);
        fab.onERC1155Received(address(fab), address(0), 0, 1, "");

        vm.prank(address(parts));
        vm.expectRevert(Fab.UnexpectedParts.selector);
        fab.onERC1155Received(address(fab), address(0), 0, 1, "");

        vm.prank(address(parts));
        vm.expectRevert(Fab.UnexpectedParts.selector);
        fab.onERC1155BatchReceived(address(fab), address(0), new uint256[](0), new uint256[](0), "");

        assertTrue(fab.supportsInterface(type(IERC1155Receiver).interfaceId), "ERC-1155 receiver");
        assertTrue(fab.supportsInterface(0x01ffc9a7), "ERC-165");
        assertFalse(fab.supportsInterface(0xffffffff), "not everything");
    }

    // ---------------------------------------------------------------- ledgers (M1, M2)

    /// Invariant M1: plain OKB transfers are refused.
    function test_Ledgers_PlainOkbIsRefused() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(fab).call{value: 1 ether}("");
        assertFalse(ok, "plain OKB was accepted");
        vm.prank(stranger);
        (ok,) = address(fab).call{value: 1 ether}(hex"12345678");
        assertFalse(ok, "OKB with an unknown call was accepted");
    }

    function test_FundOkbFloat_AnyoneAddsToTheFloatOnly() public {
        uint256 floatBefore = fab.okbFloat();
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        fab.fundOkbFloat{value: 0.25 ether}();
        assertEq(fab.okbFloat(), floatBefore + 0.25 ether, "float grew");
        assertEq(fab.okbIncome(), 0, "income did not");
    }

    /// Invariant M1: OKB that arrives without a call can only be moved into the float.
    function test_CreditStrayOkb_MovesForcedOkbIntoTheFloat() public {
        vm.expectRevert(Fab.NothingToMove.selector);
        fab.creditStrayOkb();

        uint256 floatBefore = fab.okbFloat();
        vm.deal(address(fab), address(fab).balance + 0.4 ether);
        vm.prank(stranger);
        fab.creditStrayOkb();
        assertEq(fab.okbFloat(), floatBefore + 0.4 ether, "stray OKB joined the float");
        assertEq(fab.okbIncome() + fab.okbFloat(), address(fab).balance, "every wei is on a ledger");
    }

    /// Invariant M2: income leaves only by the operator's hand and only to the payout address.
    function test_WithdrawIncome_OperatorOnlyAndOnlyToPayout() public {
        _pay(learner, Course.NOT, Chips.notGate());
        uint256 income = fab.okbIncome();

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        fab.withdrawIncome(1);

        vm.startPrank(operator);
        vm.expectRevert(Fab.AmountAboveLedger.selector);
        fab.withdrawIncome(income + 1);

        uint256 floatBefore = fab.okbFloat();
        uint256 payoutBefore = payout.balance;
        fab.withdrawIncome(income);
        vm.stopPrank();
        assertEq(payout.balance - payoutBefore, income, "payout received the income");
        assertEq(operator.balance, 0, "the operator received nothing");
        assertEq(fab.okbIncome(), 0, "ledger emptied");
        assertEq(fab.okbFloat(), floatBefore, "float untouched");
    }

    /// Invariant M2: float leaves only by the operator's hand and only to the payout address.
    function test_WithdrawFloat_OperatorOnlyAndOnlyToPayout() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        fab.withdrawFloat(1, 1);

        uint256 okb = fab.okbFloat();
        uint256 bemHeld = bem.balanceOf(address(fab));
        vm.startPrank(operator);
        vm.expectRevert(Fab.AmountAboveLedger.selector);
        fab.withdrawFloat(okb + 1, 0);
        vm.expectRevert();
        fab.withdrawFloat(0, bemHeld + 1);

        uint256 payoutOkb = payout.balance;
        uint256 payoutBem = bem.balanceOf(payout);
        fab.withdrawFloat(okb, bemHeld);
        vm.stopPrank();
        assertEq(payout.balance - payoutOkb, okb, "payout received the OKB float");
        assertEq(bem.balanceOf(payout) - payoutBem, bemHeld, "payout received the BEM float");
        assertEq(fab.okbFloat(), 0, "OKB float emptied");
        assertEq(bem.balanceOf(address(fab)), 0, "BEM float emptied");
    }

    /// Invariant M1: the float is never withdrawn as income.
    function test_WithdrawIncome_CannotReachTheFloat() public {
        assertGt(fab.okbFloat(), 0, "there is float to reach for");
        vm.prank(operator);
        vm.expectRevert(Fab.AmountAboveLedger.selector);
        fab.withdrawIncome(1);
    }

    function test_Withdrawals_WorkWhilePaused() public {
        _pay(learner, Course.NOT, Chips.notGate());
        vm.startPrank(operator);
        fab.pause();
        fab.withdrawIncome(fab.okbIncome());
        fab.withdrawFloat(fab.okbFloat(), bem.balanceOf(address(fab)));
        vm.stopPrank();
        assertEq(address(fab).balance, 0, "everything withdrawn");
    }

    function test_Rescue_SendsStrayTokensToPayoutAndNeverBem() public {
        StrayToken stray = new StrayToken();
        vm.expectRevert(Fab.NothingToMove.selector);
        fab.rescue(stray);

        stray.transfer(address(fab), 5e18);
        vm.prank(stranger);
        fab.rescue(stray);
        assertEq(stray.balanceOf(payout), 5e18, "stray token went to payout");

        vm.prank(stranger);
        vm.expectRevert(Fab.BemIsTheFloat.selector);
        fab.rescue(IERC20(address(bem)));
    }

    /// Invariant S6: every entry point that changes state shares one guard, so code that runs while
    /// the Fab sends a token cannot touch a ledger.
    function test_Rescue_ATokenThatCallsBackIntoTheFabIsRefused() public {
        CallbackToken token = new CallbackToken(fab);
        vm.deal(address(token), 1 ether);
        uint256 floatBefore = fab.okbFloat();

        vm.prank(stranger);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        fab.rescue(token);
        assertEq(fab.okbFloat(), floatBefore, "the float did not move");
        assertEq(token.balanceOf(address(fab)), 5e18, "the token was not swept");
    }

    // ---------------------------------------------------------------- settings

    function test_Settings_OperatorOnly() public {
        bytes memory reason = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger);
        vm.startPrank(stranger);
        vm.expectRevert(reason);
        fab.setPrice(1, PRICE);
        vm.expectRevert(reason);
        fab.setFree(1, true);
        vm.expectRevert(reason);
        fab.setDailyFreeCap(1);
        vm.expectRevert(reason);
        fab.setRelay(stranger);
        vm.expectRevert(reason);
        fab.setMaxBemPerChip(1);
        vm.expectRevert(reason);
        fab.pause();
        vm.stopPrank();

        vm.prank(operator);
        fab.pause();
        vm.prank(stranger);
        vm.expectRevert(reason);
        fab.unpause();
    }

    function test_Settings_RefuseUnknownLessonsAndPricesBelowTheFee() public {
        vm.startPrank(operator);
        vm.expectRevert(abi.encodeWithSelector(LessonBook.UnknownLesson.selector, 99));
        fab.setPrice(99, PRICE);
        vm.expectRevert(abi.encodeWithSelector(LessonBook.UnknownLesson.selector, 99));
        fab.setFree(99, true);
        vm.expectRevert(abi.encodeWithSelector(Fab.PriceBelowTapeOutFee.selector, tapeoutFee - 1, tapeoutFee));
        fab.setPrice(1, tapeoutFee - 1);
        fab.setPrice(1, tapeoutFee);
        assertEq(fab.priceOf(1), tapeoutFee, "a price equal to the fee is allowed");
        vm.stopPrank();
    }

    /// Invariant R6: only a lesson graded inside its tape-out can be free, so the relay never has
    /// to send a grading call. The 4-bit adder samples its runs.
    function test_SetFree_RefusesALessonThatSamplesItsRuns() public {
        uint256 adder = _addStandalone(Course.ADDER4);
        assertGt(book.lesson(adder).tests, 0, "the adder samples");

        vm.startPrank(operator);
        vm.expectRevert(abi.encodeWithSelector(Fab.LessonNotGradedInTapeOut.selector, adder));
        fab.setFree(adder, true);
        assertFalse(fab.isFree(adder), "not free");

        fab.setFree(adder, false);
        fab.setFree(Course.NOT, false);
        assertFalse(fab.isFree(Course.NOT), "unmarking a free lesson always works");
        fab.setFree(Course.NOT, true);
        assertTrue(fab.isFree(Course.NOT), "a lesson graded in its tape-out can be free");
        vm.stopPrank();
    }

    /// Invariant M2: no setting touches a maker, a result or a lesson.
    function test_Settings_CannotTouchAMakerAResultOrALesson() public {
        uint256 id = _pay(learner, Course.NOT, Chips.notGate());
        bytes32 lessonBefore = keccak256(abi.encode(book.lesson(Course.NOT), book.rowsOf(Course.NOT)));

        vm.startPrank(operator);
        fab.setPrice(Course.NOT, 1 ether);
        fab.setFree(Course.NOT, false);
        fab.setDailyFreeCap(0);
        fab.setRelay(address(0));
        fab.setMaxBemPerChip(0);
        fab.pause();
        fab.withdrawIncome(fab.okbIncome());
        fab.withdrawFloat(fab.okbFloat(), bem.balanceOf(address(fab)));
        vm.stopPrank();

        assertEq(fab.makerOf(id), learner, "maker unchanged");
        assertEq(grader.passedBy(id), learner, "result unchanged");
        assertEq(credential.ownerOf(credential.tokenOf(learner, Course.NOT)), learner, "credential unchanged");
        assertEq(
            keccak256(abi.encode(book.lesson(Course.NOT), book.rowsOf(Course.NOT))), lessonBefore, "lesson unchanged"
        );
    }
}
