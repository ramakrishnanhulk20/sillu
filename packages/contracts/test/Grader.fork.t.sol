// Not covered here: a sequencer that chooses block hashes to favour a chip (named in the threat model as trusted), gas costs after a future X Layer repricing (the allowance has room, measured in test/Course.fork.t.sol), and chips larger than the course's lessons allow. Block hashes are set by the test, since a fork cannot produce new blocks; the EIP-2935 history contract is the real one from X Layer with one slot written by the test.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm, console} from "forge-std/Test.sol";
import {CourseFixture} from "./CourseFixture.sol";
import {Course} from "../script/course/Course.sol";
import {Netlist} from "../script/course/Netlist.sol";
import {Chips} from "../script/course/Chips.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Credential} from "../src/Credential.sol";
import {Grader, IChipRecords} from "../src/Grader.sol";
import {ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

contract GraderForkTest is CourseFixture {
    using Netlist for Netlist.Chip;

    address internal constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;

    address internal learner = makeAddr("learner");
    address internal other = makeAddr("other");

    uint256 internal notLesson;
    uint256 internal andLesson;
    uint256 internal fullAdderLesson;
    uint256 internal adderLesson;
    uint256 internal memoryLesson;

    event Submitted(uint256 indexed circuitId, address indexed learner, uint256 indexed lessonId, uint256 sameDesignAs);
    event Graded(
        uint256 indexed circuitId,
        address indexed learner,
        uint256 indexed lessonId,
        Grader.Status status,
        uint32 testsRun,
        uint32 failedRun,
        uint32 failedBeat
    );
    event GradingPaused(uint256 indexed circuitId, uint32 testsDone, uint32 beatsDone);
    event RecordSet(uint256 indexed lessonId, uint256 indexed circuitId, address indexed holder, uint32 gates);

    /// Each lesson stands alone here, so a test reaches the one it needs without the ones before it.
    function setUp() public {
        _setUpCourse();
        notLesson = _addStandalone(Course.NOT);
        andLesson = _addStandalone(Course.AND);
        fullAdderLesson = _addStandalone(Course.FULL_ADDER);
        adderLesson = _addStandalone(Course.ADDER4);
        memoryLesson = _addStandalone(Course.MEMORY_BIT);
    }

    // ---------------------------------------------------------------- helpers

    /// Any two-input function, by its truth table: bit m of `table` is the output for input m.
    function _function2(uint256 table) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        uint24 notA = c.inv(c.pin(0));
        uint24 notB = c.inv(c.pin(1));
        uint24 none = Netlist.HIGH;
        for (uint256 m = 0; m < 4; ++m) {
            if ((table >> m) & 1 == 1) {
                none = c.and2(none, c.nand(m & 1 == 1 ? c.pin(0) : notA, m & 2 == 2 ? c.pin(1) : notB));
            }
        }
        c.inv(none);
    }

    /// A 4-bit adder that is right on the lesson's eight chosen cases and wrong on one input in
    /// eight: it flips the lowest sum bit whenever a is 2, 6, 10 or 14 and b is even.
    function _subtlyWrongAdder() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(9);
        uint24 carry = c.pin(8);
        uint24[4] memory left;
        uint24[4] memory right;
        uint24 lastN1;
        uint24 lastN4;
        for (uint256 i = 0; i < 4; i++) {
            uint24 n1 = c.nand(c.pin(i), c.pin(4 + i));
            uint24 x = c.nand(c.nand(c.pin(i), n1), c.nand(c.pin(4 + i), n1));
            uint24 n4 = c.nand(x, carry);
            left[i] = c.nand(x, n4);
            right[i] = c.nand(carry, n4);
            if (i < 3) carry = c.nand(n1, n4);
            else (lastN1, lastN4) = (n1, n4);
        }
        uint24 sum0 = c.nand(left[0], right[0]);
        uint24 flip = c.and2(c.and2(c.pin(1), c.inv(c.pin(0))), c.inv(c.pin(4)));
        uint24 both = c.nand(sum0, flip);
        uint24 x2 = c.nand(sum0, both);
        uint24 x3 = c.nand(flip, both);
        c.nand(x2, x3);
        for (uint256 i = 1; i < 4; i++) {
            c.nand(left[i], right[i]);
        }
        c.nand(lastN1, lastN4);
    }

    function _wrongOn(uint256 v) internal pure returns (bool) {
        return (v >> 1) & 1 == 1 && v & 1 == 0 && (v >> 4) & 1 == 0;
    }

    /// The stored run the published rule picks for a sampled test.
    function _sampledRun(uint256 circuitId, bytes32 blockHash, uint256 test, LessonBook.Lesson memory l)
        internal
        pure
        returns (uint256)
    {
        bytes32 seed = keccak256(abi.encode(blockHash, circuitId));
        return l.fixedTests + uint256(keccak256(abi.encode(seed, test))) % (l.runs - l.fixedTests);
    }

    function _adderInput(uint256 run) internal view returns (uint256) {
        (bytes memory inputs,) = book.expected(adderLesson, run, 0);
        return uint8(inputs[0]) | (uint256(uint8(inputs[1])) << 8);
    }

    /// Tapes a chip out straight on the Sillu processor, around the Fab.
    function _tapeOutDirectly(address maker, Netlist.Chip memory chip, uint32 nOut) internal returns (uint256 id) {
        if (chip.nands > 0) _buyParts(maker, parts, 0, chip.nands);
        if (chip.latches > 0) _buyParts(maker, parts, 1, chip.latches);
        vm.deal(maker, maker.balance + tapeoutFee);
        vm.prank(maker);
        id = circuits.tapeout{value: tapeoutFee}(chip.nl, chip.nIn, nOut);
    }

    /// Calls submit as the Fab would, with the Fab made to vouch for a chip it never made.
    function _submitAsFab(uint256 id, address maker, uint256 lessonId, bytes memory netlist) internal {
        vm.mockCall(address(fab), abi.encodeCall(IChipRecords.chipOf, (id)), abi.encode(maker, lessonId));
        vm.prank(address(fab));
        grader.submit(id, netlist);
    }

    function _referenceAdder(address maker) internal returns (uint256 id) {
        uint256 fullAdder = _pay(maker, fullAdderLesson, Chips.fullAdder());
        id = _pay(maker, adderLesson, Chips.adder4(address(circuits), fullAdder));
    }

    // ---------------------------------------------------------------- wiring (O1, CR1)

    /// Deploys a Grader from an outside call. With forge's dynamic test linking a `new` inside a test
    /// is a cheatcode, and an expected revert on a cheatcode ends the whole test as if it had passed.
    function newGrader(ICircuits circuits_, LessonBook book_, Credential credential_, address fab_)
        external
        returns (Grader)
    {
        return new Grader(circuits_, book_, credential_, fab_);
    }

    /// Deploys a Credential that names the Grader deployed right after it, reading lesson names from
    /// `credentialBook`, then that Grader on this suite's book. Both in one call, so the address
    /// worked out for the Grader is the one it gets.
    function newGraderWithItsOwnCredential(LessonBook credentialBook) external returns (Grader g, address predicted) {
        predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        Credential c = new Credential(predicted, credentialBook);
        g = new Grader(circuits, book, c, address(fab));
    }

    function test_Constructor_RefusesACredentialThatNamesAnotherGrader() public {
        vm.expectRevert(Grader.WiringMismatch.selector);
        this.newGrader(circuits, book, credential, address(fab));

        // A Credential that does name the new Grader is taken when it reads this book, and refused
        // when it reads lesson names from another.
        (Grader g, address predicted) = this.newGraderWithItsOwnCredential(book);
        assertEq(address(g), predicted, "the Credential named the Grader that was deployed");
        vm.expectRevert(Grader.WiringMismatch.selector);
        this.newGraderWithItsOwnCredential(LessonBook(address(1)));
    }

    function test_Constructor_RefusesZeroAddresses() public {
        vm.expectRevert(Grader.ZeroAddress.selector);
        this.newGrader(ICircuits(address(0)), book, credential, address(fab));
        vm.expectRevert(Grader.ZeroAddress.selector);
        this.newGrader(circuits, LessonBook(address(0)), credential, address(fab));
        vm.expectRevert(Grader.ZeroAddress.selector);
        this.newGrader(circuits, book, credential, address(0));
    }

    // ---------------------------------------------------------------- G1, G2, G8, G11

    /// Invariant G2: submit takes calls from the Fab alone.
    function testFuzz_Submit_OnlyTheFab(address caller) public {
        vm.assume(caller != address(fab));
        vm.prank(caller);
        vm.expectRevert(Grader.OnlyFab.selector);
        grader.submit(1, Chips.notGate().nl);
    }

    /// Invariants G2 and G8: a chip taped out around the Fab can never be graded, because the
    /// Grader reads the maker back from the Fab and the Fab has no record of it.
    function test_Submit_RefusesAChipTheFabDidNotMake() public {
        uint256 id = _tapeOutDirectly(learner, Chips.notGate(), 1);
        vm.prank(address(fab));
        vm.expectRevert(abi.encodeWithSelector(Grader.UnknownChip.selector, id));
        grader.submit(id, Chips.notGate().nl);
        assertEq(uint8(_status(id)), uint8(Grader.Status.None), "never submitted");
    }

    /// Invariant G11: a chip is submitted, and so graded, at most once.
    function test_Submit_OncePerChip() public {
        uint256 id = _pay(learner, notLesson, Chips.notGate());
        vm.prank(address(fab));
        vm.expectRevert(abi.encodeWithSelector(Grader.AlreadySubmitted.selector, id));
        grader.submit(id, Chips.notGate().nl);
    }

    /// Invariant G1: a lesson that checks every run is graded in the tape-out transaction; a sampled
    /// one waits for a block strictly after it.
    function test_Submit_GradesInlineOrWaitsForALaterBlock() public {
        uint256 id = circuits.nextId() + 1;
        vm.expectEmit(address(grader));
        emit Submitted(id, learner, notLesson, 0);
        vm.expectEmit(address(grader));
        emit RecordSet(notLesson, id, learner, 1);
        vm.expectEmit(address(grader));
        emit Graded(id, learner, notLesson, Grader.Status.Passed, 2, 0, 0);
        _pay(learner, notLesson, Chips.notGate());

        Grader.Chip memory atOnce = grader.chip(id);
        assertEq(uint8(atOnce.status), uint8(Grader.Status.Passed), "graded at once");
        assertEq(atOnce.seedBlock, 0, "no seed for a lesson that checks every run");
        assertEq(atOnce.testsDone, 2, "both rows");

        uint256 adder = _referenceAdder(learner);
        Grader.Chip memory sampled = grader.chip(adder);
        assertEq(uint8(sampled.status), uint8(Grader.Status.Waiting), "sampled lesson waits");
        assertEq(sampled.seedBlock, block.number + 1, "seed block is the one after the tape-out");
        assertEq(sampled.testsTotal, 24, "24 tests");
        assertEq(sampled.gates, 42, "gates counted through reuse");
        assertEq(sampled.reuses, 4, "four reused chips");
    }

    function test_Grade_NothingToGradeForUnknownOrFinalChips() public {
        vm.expectRevert(abi.encodeWithSelector(Grader.NothingToGrade.selector, 999));
        grader.grade(999);

        uint256 passed = _pay(learner, notLesson, Chips.notGate());
        vm.expectRevert(abi.encodeWithSelector(Grader.NothingToGrade.selector, passed));
        grader.grade(passed);

        // Invariant G11: a failed chip is never graded again.
        uint256 failed = _pay(learner, andLesson, Chips.orGate());
        assertEq(uint8(_status(failed)), uint8(Grader.Status.Failed), "OR is not AND");
        vm.expectRevert(abi.encodeWithSelector(Grader.NothingToGrade.selector, failed));
        grader.grade(failed);
        assertEq(grader.gasToFinish(failed), 0, "nothing left to do");
    }

    // ---------------------------------------------------------------- G5

    /// Invariant G5: the chip's pins must equal the lesson's, checked against what TapeOut stored.
    function test_Submit_RefusesPinsThatAreNotTheLessons() public {
        uint256 id = _tapeOutDirectly(learner, Chips.andGate(), 1);
        vm.expectRevert(abi.encodeWithSelector(Grader.PinMismatch.selector, 2, 1));
        _submitAsFab(id, learner, notLesson, Chips.andGate().nl);
    }

    /// Invariant G5: a lesson without memory takes no chip with memory. The memory bit has the AND
    /// lesson's pins and fits its parts limit, so only this check stops it.
    function test_Submit_RefusesMemoryInALessonWithoutIt() public {
        Netlist.Chip memory chip = Chips.memoryBit();
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.TooMuchMemory.selector, 1, 0));
        fab.tapeOut{value: PRICE}(andLesson, chip.nl, 2, 1);
    }

    /// Invariant G5: a lesson with memory takes up to its memory limit and not one bit more. The
    /// memory bit lesson allows four; a correct memory bit with three idle bits in front holds
    /// exactly four, and with four idle bits holds one too many, though within the parts and gate
    /// limits either way.
    function test_Submit_TakesMemoryUpToTheLessonsLimit() public {
        LessonBook.Lesson memory l = book.lesson(memoryLesson);
        assertEq(l.maxStateBits, 4, "the memory bit lesson allows four bits");

        uint256 atLimit = _pay(learner, memoryLesson, _memoryBitBehindIdleBits(l.maxStateBits - 1));
        assertEq(grader.chip(atLimit).gates, 10, "seven parts and three idle bits");
        assertEq(uint8(_status(atLimit)), uint8(Grader.Status.Passed), "exactly at the limit is taken and passes");

        Netlist.Chip memory over = _memoryBitBehindIdleBits(l.maxStateBits);
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.TooMuchMemory.selector, 5, 4));
        fab.tapeOut{value: PRICE}(memoryLesson, over.nl, 2, 1);
    }

    /// The reference memory bit behind `idle` memory bits that load the data pin and drive nothing.
    function _memoryBitBehindIdleBits(uint256 idle) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        for (uint256 i = 0; i < idle; ++i) {
            (, uint256 pos) = c.latch();
            c.drive(pos, c.pin(0));
        }
        (uint24 q, uint256 bit) = c.latch();
        uint24 keep = c.nand(q, c.inv(c.pin(1)));
        uint24 take = c.nand(c.pin(0), c.pin(1));
        c.drive(bit, c.nand(keep, take));
        c.inv(c.inv(q));
    }

    /// Invariant G5: gates are counted through reuse. Eight reused full adders hold 72 gates; 25
    /// more of the chip's own make 97, one over the limit, though its own parts are well within.
    function test_Submit_CountsGatesThroughReuse() public {
        uint256 fullAdder = _pay(learner, fullAdderLesson, Chips.fullAdder());
        Netlist.Chip memory chip = _manyFullAdders(fullAdder, 8, 25);
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.TooManyGates.selector, 97, 96));
        fab.tapeOut{value: PRICE}(adderLesson, chip.nl, 9, 5);
    }

    /// Invariant G5: reused chips are limited too, since each one costs a call however few gates it holds.
    function test_Submit_RefusesMoreReusedChipsThanTheLessonAllows() public {
        uint256 fullAdder = _pay(learner, fullAdderLesson, Chips.fullAdder());
        Netlist.Chip memory chip = _manyFullAdders(fullAdder, 9, 0);
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.TooManyReuses.selector, 9, 8));
        fab.tapeOut{value: PRICE}(adderLesson, chip.nl, 9, 5);
    }

    /// Invariant G5: reuse is counted at every level. Three reused adders are three records, and 15
    /// reused chips once the four full adders inside each are counted.
    function test_Submit_CountsReusedChipsAtEveryLevel() public {
        uint256 aluLesson = _addStandalone(Course.ALU);
        uint256 adder = _referenceAdder(learner);
        assertEq(uint8(_gradeSampled(adder)), uint8(Grader.Status.Passed), "adder passes");

        Netlist.Chip memory chip = Netlist.start(12);
        uint24[] memory ins = new uint24[](9);
        for (uint256 i = 0; i < 9; ++i) {
            ins[i] = chip.pin(i);
        }
        for (uint256 i = 0; i < 3; ++i) {
            chip.ref(address(circuits), adder, ins, 5);
        }
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.TooManyReuses.selector, 15, 12));
        fab.tapeOut{value: PRICE}(aluLesson, chip.nl, 12, 5);
    }

    function test_Submit_RefusesANetlistLongerThanTheLessonAllows() public {
        uint256 id = _tapeOutDirectly(learner, Chips.notGate(), 1);
        vm.expectRevert(abi.encodeWithSelector(Grader.NetlistTooLong.selector, 63, 56));
        _submitAsFab(id, learner, notLesson, new bytes(63));
    }

    function _manyFullAdders(uint256 fullAdder, uint256 reused, uint256 ownGates)
        internal
        view
        returns (Netlist.Chip memory c)
    {
        c = Netlist.start(9);
        uint24[] memory ins = new uint24[](3);
        ins[0] = c.pin(0);
        ins[1] = c.pin(1);
        ins[2] = c.pin(2);
        for (uint256 i = 0; i < ownGates; ++i) {
            c.nand(c.pin(0), c.pin(1));
        }
        for (uint256 i = 0; i < reused; ++i) {
            c.ref(address(circuits), fullAdder, ins, 2);
        }
    }

    // ---------------------------------------------------------------- G9, G10, G12

    /// Invariant G10: a chip on another processor cannot be reused, though TapeOut itself allows it.
    function test_Lineage_RefusesAChipFromAnotherProcessor() public {
        vm.startPrank(stranger);
        deal(address(bem), stranger, FACTORY.deployFee());
        bem.approve(address(FACTORY), FACTORY.deployFee());
        (address otherParts, address otherCircuits) = FACTORY.createCPU("Elsewhere", "ELSE", "another processor", 1e9, 1);
        vm.stopPrank();
        _buyParts(stranger, ITransistors(otherParts), 0, 9);
        vm.deal(stranger, tapeoutFee);
        vm.prank(stranger);
        uint256 foreign = ICircuits(otherCircuits).tapeout{value: tapeoutFee}(Chips.fullAdder().nl, 3, 2);

        Netlist.Chip memory chip = Chips.adder4(otherCircuits, foreign);
        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.ForeignReuse.selector, otherCircuits));
        fab.tapeOut{value: PRICE}(adderLesson, chip.nl, 9, 5);
    }

    /// Invariant G10: every reused chip must have passed, for this same maker.
    function test_Lineage_RefusesChipsThatHaveNotPassedForThisMaker() public {
        uint256 someoneElses = _pay(other, fullAdderLesson, Chips.fullAdder());
        uint256 failed = _pay(learner, fullAdderLesson, _fullAdderThatIgnoresItsCarry());
        assertEq(uint8(_status(failed)), uint8(Grader.Status.Failed), "the wrong full adder fails");
        uint256 aroundTheFab = _tapeOutDirectly(learner, Chips.fullAdder(), 2);

        uint256[3] memory refused = [someoneElses, failed, aroundTheFab];
        for (uint256 i = 0; i < 3; ++i) {
            Netlist.Chip memory chip = Chips.adder4(address(circuits), refused[i]);
            vm.deal(learner, PRICE);
            vm.prank(learner);
            vm.expectRevert(abi.encodeWithSelector(Grader.ReuseNotPassedByMaker.selector, refused[i]));
            fab.tapeOut{value: PRICE}(adderLesson, chip.nl, 9, 5);
        }
    }

    function _fullAdderThatIgnoresItsCarry() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(3);
        uint24 n1 = c.nand(c.pin(0), c.pin(1));
        c.nand(c.nand(c.pin(0), n1), c.nand(c.pin(1), n1));
        c.inv(n1);
    }

    /// Invariant G10: a chip still waiting to be graded has not passed yet.
    function test_Lineage_RefusesAChipStillWaitingForItsGrade() public {
        uint256 aluLesson = _addStandalone(Course.ALU);
        uint256 adder = _referenceAdder(learner);
        Netlist.Chip memory alu = Chips.alu4(address(circuits), adder);

        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.ReuseNotPassedByMaker.selector, adder));
        fab.tapeOut{value: PRICE}(aluLesson, alu.nl, 12, 5);

        _gradeSampled(adder);
        uint256 id = _pay(learner, aluLesson, alu);
        assertEq(uint8(_gradeSampled(id)), uint8(Grader.Status.Passed), "accepted once the adder has passed");
    }

    /// Invariant G9: a chip earns credit for its maker only, however often it changes hands.
    function test_Credit_StaysWithTheMakerWhenTheChipIsSold() public {
        uint256 fullAdder = _pay(learner, fullAdderLesson, Chips.fullAdder());
        vm.prank(learner);
        circuits.transferFrom(learner, other, fullAdder);
        assertEq(circuits.ownerOf(fullAdder), other, "the chip itself has a new owner");

        Netlist.Chip memory chip = Chips.adder4(address(circuits), fullAdder);
        vm.deal(other, PRICE);
        vm.prank(other);
        vm.expectRevert(abi.encodeWithSelector(Grader.ReuseNotPassedByMaker.selector, fullAdder));
        fab.tapeOut{value: PRICE}(adderLesson, chip.nl, 9, 5);

        uint256 adder = _pay(learner, adderLesson, chip);
        vm.prank(learner);
        circuits.transferFrom(learner, other, adder);
        _gradeSampled(adder);

        assertEq(grader.passedBy(fullAdder), learner, "the pass is still the maker's");
        assertEq(grader.passedBy(adder), learner, "a chip sold before its grade still passes for its maker");
        assertEq(grader.passOf(other, adderLesson), 0, "the buyer earned nothing");
        assertEq(credential.balanceOf(other), 0, "and holds no credential");
        assertEq(credential.ownerOf(credential.tokenOf(learner, adderLesson)), learner, "credential to the maker");
    }

    /// Invariant G12: a chip is accepted only if its maker has passed every lesson that one requires.
    function test_Required_OnlyTheMakersOwnPassesCount() public {
        uint256[] memory required = new uint256[](2);
        required[0] = notLesson;
        required[1] = andLesson;
        (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(Course.OR);
        vm.startPrank(operator);
        uint256 orLesson = book.addLesson("OR gate", l, tests, required);
        fab.setPrice(orLesson, PRICE);
        vm.stopPrank();
        Netlist.Chip memory chip = Chips.orGate();

        _pay(other, notLesson, Chips.notGate());
        _pay(other, andLesson, Chips.andGate());
        _pay(learner, notLesson, Chips.notGate());

        vm.deal(learner, PRICE);
        vm.prank(learner);
        vm.expectRevert(abi.encodeWithSelector(Grader.MissingRequiredLesson.selector, andLesson));
        fab.tapeOut{value: PRICE}(orLesson, chip.nl, 2, 1);

        _pay(learner, andLesson, Chips.andGate());
        assertEq(uint8(_status(_pay(learner, orLesson, chip))), uint8(Grader.Status.Passed), "accepted once both passed");
    }

    // ---------------------------------------------------------------- G6

    /// Invariant G6: of the 16 functions two inputs can have, the AND lesson passes exactly one.
    function test_Pass_OnlyTheRightFunctionOfSixteen() public {
        (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(Course.AND);
        l.maxParts = 24;
        l.maxGates = 24;
        l.maxNetlistBytes = 168;
        vm.startPrank(operator);
        uint256 lessonId = book.addLesson("AND gate with room", l, tests, new uint256[](0));
        fab.setPrice(lessonId, PRICE);
        vm.stopPrank();

        uint256 passes;
        for (uint256 table = 0; table < 16; ++table) {
            uint256 id = _pay(learner, lessonId, _function2(table));
            bool passed = _status(id) == Grader.Status.Passed;
            assertEq(passed, table == 8, "wrong verdict for a two-input function");
            if (passed) ++passes;
        }
        assertEq(passes, 1, "exactly one function is AND");
    }

    /// Invariant G6: outputs are compared over exactly the lesson's output pins. Junk above the
    /// last pin in the stored row does not fail a correct chip.
    function test_Pass_IgnoresBitsAboveTheLastOutputPin() public {
        (LessonBook.Lesson memory l,) = Course.lesson(Course.NOT);
        vm.startPrank(operator);
        uint256 lessonId = book.addLesson("NOT with junk above", l, hex"00ff01fe", new uint256[](0));
        fab.setPrice(lessonId, PRICE);
        vm.stopPrank();
        assertEq(uint8(_status(_pay(learner, lessonId, Chips.notGate()))), uint8(Grader.Status.Passed), "NOT passes");
        assertEq(uint8(_status(_pay(learner, lessonId, _buffer()))), uint8(Grader.Status.Failed), "a buffer fails");
    }

    function _buffer() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(1);
        c.inv(c.inv(c.pin(0)));
    }

    function test_Fail_NamesTheRowThatFailed() public {
        uint256 id = circuits.nextId() + 1;
        // OR agrees with AND on input 0 and first differs on input 1.
        vm.expectEmit(address(grader));
        emit Graded(id, learner, andLesson, Grader.Status.Failed, 2, 1, 0);
        _pay(learner, andLesson, Chips.orGate());
        (, uint32 done, uint32 total) = grader.statusOf(id);
        assertEq(done, 2, "stopped at the second row");
        assertEq(total, 4, "of four");
        assertEq(grader.passedBy(id), address(0), "a failed chip passed for nobody");
    }

    /// Invariant G6, for a chip with memory: the run is stepped beat by beat from a cleared start.
    function test_Pass_StepsAChipWithMemoryThroughItsRun() public {
        uint256 good = _pay(learner, memoryLesson, Chips.memoryBit());
        assertEq(uint8(_status(good)), uint8(Grader.Status.Passed), "memory bit passes its 12 beats");

        // A wire from data to output has the right pins and no memory at all.
        Netlist.Chip memory wire = Netlist.start(2);
        wire.inv(wire.inv(wire.pin(0)));
        uint256 id = circuits.nextId() + 1;
        vm.expectEmit(address(grader));
        emit Graded(id, learner, memoryLesson, Grader.Status.Failed, 1, 0, 1);
        _pay(learner, memoryLesson, wire);
    }

    /// Invariant G6: every output pin is compared, across whole bytes and the bits left over. Nine
    /// outputs span a full byte and one more bit; eight fill a byte exactly. A chip wrong on any
    /// one pin fails.
    function test_Pass_ComparesEveryOutputPinAcrossBytes() public {
        (LessonBook.Lesson memory l,) = Course.lesson(Course.NOT);
        l.maxParts = 16;
        l.maxGates = 16;
        l.maxNetlistBytes = 112;
        vm.startPrank(operator);
        // Copies of NOT: all ones for input 0, all zeros for input 1.
        l.nOut = 9;
        uint256 nine = book.addLesson("Nine inverters", l, hex"00ff01010000", new uint256[](0));
        l.nOut = 8;
        uint256 eight = book.addLesson("Eight inverters", l, hex"00ff0100", new uint256[](0));
        fab.setPrice(nine, PRICE);
        fab.setPrice(eight, PRICE);
        vm.stopPrank();

        assertEq(uint8(_status(_pay(learner, nine, _inverters(9, 9)))), uint8(Grader.Status.Passed), "nine pass");
        assertEq(uint8(_status(_pay(learner, nine, _inverters(9, 3)))), uint8(Grader.Status.Failed), "wrong pin 3");
        assertEq(uint8(_status(_pay(learner, nine, _inverters(9, 8)))), uint8(Grader.Status.Failed), "wrong pin 8");
        assertEq(uint8(_status(_pay(learner, eight, _inverters(8, 8)))), uint8(Grader.Status.Passed), "eight pass");
        assertEq(uint8(_status(_pay(learner, eight, _inverters(8, 7)))), uint8(Grader.Status.Failed), "wrong pin 7");
    }

    /// `count` outputs that invert the input, except output `buffered`, which passes it straight
    /// through. With `buffered` equal to `count`, every output inverts.
    function _inverters(uint256 count, uint256 buffered) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(1);
        uint24 inverted = c.inv(c.pin(0));
        for (uint256 i = 0; i < count; ++i) {
            c.inv(i == buffered ? inverted : c.pin(0));
        }
    }

    /// Invariant G6: an answer too short to hold every output pin is a fail, not a pass.
    function test_Fail_AnAnswerShorterThanTheOutputPins() public {
        vm.mockCall(address(circuits), abi.encodeWithSelector(ICircuits.eval.selector), abi.encode(bytes("")));
        uint256 id = _pay(learner, notLesson, Chips.notGate());
        assertEq(uint8(_status(id)), uint8(Grader.Status.Failed), "an empty answer passed");
    }

    // ---------------------------------------------------------------- G3: the seed

    function test_Grade_WaitsUntilTheSeedBlockHasPassed() public {
        uint256 id = _referenceAdder(learner);
        uint256 seedBlock = grader.chip(id).seedBlock;

        vm.expectRevert(abi.encodeWithSelector(Grader.SeedNotReady.selector, seedBlock));
        grader.grade(id);
        vm.roll(seedBlock);
        vm.expectRevert(abi.encodeWithSelector(Grader.SeedNotReady.selector, seedBlock));
        grader.grade(id);

        vm.roll(seedBlock + 1);
        vm.setBlockhash(seedBlock, SEED_HASH);
        assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Passed), "graded one block after the seed block");
    }

    /// Invariant G3: the tests run are the lesson's chosen cases and then exactly the runs the seed
    /// block's hash picks. Checked by watching which inputs the chip is run on.
    function test_Grade_RunsTheChosenCasesThenTheRunsTheSeedPicks() public {
        uint256 id = _referenceAdder(learner);
        LessonBook.Lesson memory l = book.lesson(adderLesson);
        _reachSeed(id, SEED_HASH);

        for (uint256 test = 0; test < l.tests; ++test) {
            uint256 run = test < l.fixedTests ? test : _sampledRun(id, SEED_HASH, test, l);
            (bytes memory inputs,) = book.expected(adderLesson, run, 0);
            vm.expectCall(address(circuits), abi.encodeCall(ICircuits.eval, (id, inputs)));
        }
        grader.grade(id);
    }

    /// Invariants G3 and G6: a chip wrong on one input in eight, and right on every chosen case,
    /// passes or fails with the block hash, exactly as the published rule says it will.
    function test_Grade_ASubtlyWrongChipLivesOrDiesByTheSeed() public {
        LessonBook.Lesson memory l = book.lesson(adderLesson);
        uint256 passed;
        uint256 failed;
        for (uint256 i = 0; i < 40; ++i) {
            uint256 id = _pay(learner, adderLesson, _subtlyWrongAdder());
            bytes32 blockHash = keccak256(abi.encode("seed", i));

            bool caught = false;
            for (uint256 test = l.fixedTests; test < l.tests && !caught; ++test) {
                caught = _wrongOn(_adderInput(_sampledRun(id, blockHash, test, l)));
            }
            _reachSeed(id, blockHash);
            Grader.Status status = grader.grade(id);
            assertEq(uint8(status), uint8(caught ? Grader.Status.Failed : Grader.Status.Passed), "not what the rule says");
            if (caught) ++failed;
            else ++passed;
        }
        assertGt(failed, 30, "most block hashes catch a chip wrong on an eighth of its inputs");
        assertGt(passed, 0, "and some do not, as the lesson's published odds say");
    }

    /// Invariant G3: between 257 and 8,191 blocks later the hash comes from X Layer's block-hash
    /// history, and the grading uses it.
    function test_Grade_ReadsAnOlderSeedFromTheBlockHashHistory() public {
        uint256 id = _referenceAdder(learner);
        LessonBook.Lesson memory l = book.lesson(adderLesson);
        uint256 seedBlock = grader.chip(id).seedBlock;
        bytes32 planted = keccak256("hash from the history contract");

        vm.roll(seedBlock + 8191);
        vm.store(HISTORY, bytes32(seedBlock % 8191), planted);
        (bytes memory inputs,) = book.expected(adderLesson, _sampledRun(id, planted, l.fixedTests, l), 0);
        vm.expectCall(address(circuits), abi.encodeCall(ICircuits.eval, (id, inputs)));
        assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Passed), "graded at the edge of the history window");
    }

    /// Invariant G3: a zero or unavailable hash never yields tests.
    function test_Grade_AZeroHashInsideTheWindowGradesNothing() public {
        uint256 id = _referenceAdder(learner);
        uint256 seedBlock = grader.chip(id).seedBlock;

        vm.roll(seedBlock + 5);
        vm.setBlockhash(seedBlock, bytes32(0));
        vm.expectCall(address(circuits), abi.encodeWithSelector(ICircuits.eval.selector), 0);
        vm.expectRevert(abi.encodeWithSelector(Grader.SeedUnavailable.selector, seedBlock));
        grader.grade(id);

        vm.roll(seedBlock + 5000);
        vm.store(HISTORY, bytes32(seedBlock % 8191), bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(Grader.SeedUnavailable.selector, seedBlock));
        grader.grade(id);
        assertEq(uint8(_status(id)), uint8(Grader.Status.Waiting), "still waiting, nothing recorded");
    }

    /// Invariant G3: once the seed block has left the history window the chip expires for good.
    function test_Grade_ExpiresOnceTheSeedBlockHasAgedOut() public {
        uint256 id = _referenceAdder(learner);
        uint256 seedBlock = grader.chip(id).seedBlock;

        vm.roll(seedBlock + 8192);
        vm.expectEmit(address(grader));
        emit Graded(id, learner, adderLesson, Grader.Status.Expired, 0, 0, 0);
        vm.prank(stranger);
        assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Expired), "expired");

        // Never re-armed: not by another call, not if a hash for that block turns up later.
        vm.store(HISTORY, bytes32(seedBlock % 8191), SEED_HASH);
        vm.setBlockhash(seedBlock, SEED_HASH);
        vm.expectRevert(abi.encodeWithSelector(Grader.NothingToGrade.selector, id));
        grader.grade(id);
        assertEq(grader.passedBy(id), address(0), "an expired chip passed for nobody");
        assertEq(grader.passOf(learner, adderLesson), 0, "no pass");
    }

    /// Once the seed has been taken, the rest of the grading no longer depends on the window.
    function test_Grade_TakingTheSeedIsProgressAndOutlivesTheWindow() public {
        uint256 id = _referenceAdder(learner);
        _reachSeed(id, SEED_HASH);

        // Enough gas to store the seed, not enough to run the chip once.
        vm.expectEmit(address(grader));
        emit GradingPaused(id, 0, 0);
        (bool ok,) = address(grader).call{gas: 900_000}(abi.encodeCall(Grader.grade, (id)));
        assertTrue(ok, "taking the seed alone is progress");
        assertEq(uint8(_status(id)), uint8(Grader.Status.Running), "running");

        vm.roll(block.number + 20_000);
        assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Passed), "finished long after the window closed");
    }

    // ---------------------------------------------------------------- G4: gas

    /// Invariant G4: grade a correct chip while lowering the gas step by step. Every call passes,
    /// makes partial progress or reverts. None records a fail.
    function test_Gas_StarvingACorrectChipNeverRecordsAFail() public {
        uint256 id = _referenceAdder(learner);
        _reachSeed(id, SEED_HASH);
        uint256 start = vm.snapshotState();

        uint256 passed;
        uint256 paused;
        uint256 reverted;
        for (uint256 gas = 9_000_000; gas >= 30_000; gas -= gas / 12) {
            (bool ok,) = address(grader).call{gas: gas}(abi.encodeCall(Grader.grade, (id)));
            Grader.Status status = _status(id);
            assertTrue(status != Grader.Status.Failed && status != Grader.Status.Expired, "a starved call recorded a fail");
            if (!ok) {
                assertEq(uint8(status), uint8(Grader.Status.Waiting), "a reverted call changed something");
                ++reverted;
            } else if (status == Grader.Status.Passed) {
                ++passed;
            } else {
                assertEq(uint8(status), uint8(Grader.Status.Running), "unexpected status");
                ++paused;
            }
            vm.revertToState(start);
        }
        assertGt(passed, 0, "no gas level finished the grading");
        assertGt(paused, 5, "too few gas levels stopped part way");
        assertGt(reverted, 5, "too few gas levels reverted");
    }

    /// Invariant G4, for a lesson graded inside its tape-out: with too little gas the whole
    /// tape-out reverts. It never leaves a correct chip marked failed.
    function test_Gas_StarvingATapeOutNeverLeavesAFailedChip() public {
        uint256 lessonId = _addStandalone(Course.INCREMENTER);
        Netlist.Chip memory chip = Chips.incrementer4();
        uint256 id = circuits.nextId() + 1;
        vm.deal(learner, 100 * PRICE);
        uint256 start = vm.snapshotState();

        uint256 passed;
        uint256 reverted;
        for (uint256 gas = 3_000_000; gas >= 200_000; gas -= gas / 15) {
            vm.prank(learner);
            (bool ok,) =
                address(fab).call{gas: gas, value: PRICE}(abi.encodeCall(fab.tapeOut, (lessonId, chip.nl, 4, 4)));
            if (ok) {
                assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "a tape-out succeeded without a pass");
                ++passed;
            } else {
                assertEq(circuits.nextId(), id - 1, "a reverted tape-out left a chip behind");
                ++reverted;
            }
            vm.revertToState(start);
        }
        assertGt(passed, 0, "no gas level was enough");
        assertGt(reverted, 5, "too few gas levels reverted");
    }

    /// Invariant G4: the chip gets exactly its lesson's allowance, whatever the caller sends.
    function test_Gas_EveryRunGetsExactlyTheLessonsAllowance() public {
        uint256 id = _referenceAdder(learner);
        LessonBook.Lesson memory l = book.lesson(adderLesson);
        _reachSeed(id, SEED_HASH);
        (bytes memory inputs,) = book.expected(adderLesson, 0, 0);
        vm.expectCall(address(circuits), 0, uint64(l.gasPerBeat), abi.encodeCall(ICircuits.eval, (id, inputs)));
        grader.grade{gas: 50_000_000}(id);
    }

    /// Invariant G4: a chip that runs out inside its allowance fails, however much gas the caller sends.
    function test_Gas_AChipThatOutrunsItsAllowanceFails() public {
        (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(Course.NOT);
        l.maxParts = 64;
        l.maxGates = 64;
        l.maxNetlistBytes = 448;
        l.gasPerBeat = 30_000;
        vm.startPrank(operator);
        uint256 lessonId = book.addLesson("NOT on a short leash", l, tests, new uint256[](0));
        fab.setPrice(lessonId, PRICE);
        vm.stopPrank();

        // A correct NOT gate behind 60 idle gates: right answers, about 150,000 gas a run.
        Netlist.Chip memory chip = Netlist.start(1);
        for (uint256 i = 0; i < 60; ++i) {
            chip.nand(chip.pin(0), chip.pin(0));
        }
        chip.inv(chip.pin(0));
        uint256 id = _pay(learner, lessonId, chip);
        assertEq(uint8(_status(id)), uint8(Grader.Status.Failed), "out of allowance is a fail");
        assertEq(circuits.eval(id, hex"00"), hex"01", "though the chip itself is correct");
    }

    function test_Gas_ACallThatCannotMoveForwardReverts() public {
        uint256 id = _referenceAdder(learner);
        _reachSeed(id, SEED_HASH);
        grader.grade{gas: 900_000}(id);

        vm.expectRevert(Grader.NotEnoughGas.selector);
        grader.grade{gas: 900_000}(id);
    }

    /// The gas figure the Grader reports is always enough to finish in one call.
    function test_Gas_GasToFinishIsEnoughToFinish() public {
        uint256 id = _referenceAdder(learner);
        _reachSeed(id, SEED_HASH);
        uint256 enough = grader.gasToFinish(id);
        assertGt(enough, 0, "something to grade");
        assertEq(uint8(grader.grade{gas: enough}(id)), uint8(Grader.Status.Passed), "finished in one call");
    }

    /// A call can run out of room after the last test and before the pass is recorded. It stops
    /// there, and the next call only records the pass. That last step is measured here against the
    /// gas the Grader keeps in reserve for it.
    function test_Gas_TheReserveCoversRecordingAPass() public {
        uint256 id = _pay(learner, _sampledMemoryLesson(), Chips.memoryBit());
        _reachSeed(id, SEED_HASH);
        uint256 start = vm.snapshotState();

        bool stoppedBeforeThePass;
        for (uint256 gas = 1_600_000; gas > 900_000 && !stoppedBeforeThePass; gas -= 5_000) {
            vm.revertToState(start);
            (bool ok,) = address(grader).call{gas: gas}(abi.encodeCall(Grader.grade, (id)));
            (Grader.Status status, uint32 done, uint32 total) = grader.statusOf(id);
            stoppedBeforeThePass = ok && status == Grader.Status.Running && done == total;
        }
        assertTrue(stoppedBeforeThePass, "no gas level stopped between the last test and the pass");

        uint256 before = gasleft();
        assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Passed), "the next call records the pass");
        uint256 used = before - gasleft();
        console.log("gas to load the lesson and record a first pass, with record and credential:", used);
        assertLt(used, 450_000, "recording a pass needs more than the reserve kept for it");
    }

    /// The memory bit's 12-beat run stored four times over, two of them checked per grading: a
    /// small lesson with memory that samples, so its grading can be split.
    function _sampledMemoryLesson() internal returns (uint256 lessonId) {
        (LessonBook.Lesson memory l, bytes memory run) = Course.lesson(Course.MEMORY_BIT);
        l.runs = 4;
        l.tests = 2;
        l.fixedTests = 1;
        vm.startPrank(operator);
        lessonId = book.addLesson("Memory bit sampled", l, abi.encodePacked(run, run, run, run), new uint256[](0));
        fab.setPrice(lessonId, PRICE);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- G16: pieces

    /// Invariant G16: grading in pieces gives the same result as grading in one call, for a chip
    /// that passes and for one that fails, down to the row that failed.
    function test_Pieces_GiveTheSameResultAsOneCall() public {
        uint256 good = _referenceAdder(learner);
        uint256 wrong = _pay(learner, adderLesson, _subtlyWrongAdder());
        bytes32 catching = _aHashThatCatches(wrong);
        _reachSeed(good, catching);

        uint256 start = vm.snapshotState();
        vm.recordLogs();
        grader.grade(good);
        grader.grade(wrong);
        bytes32 oneCall = _gradedLogs();
        vm.revertToState(start);

        vm.recordLogs();
        uint256 calls;
        while (_status(good) != Grader.Status.Passed) {
            (bool ok,) = address(grader).call{gas: 2_500_000}(abi.encodeCall(Grader.grade, (good)));
            assertTrue(ok, "a piece reverted");
            ++calls;
        }
        while (_status(wrong) != Grader.Status.Failed) {
            (bool ok,) = address(grader).call{gas: 2_500_000}(abi.encodeCall(Grader.grade, (wrong)));
            assertTrue(ok, "a piece reverted");
            ++calls;
        }
        assertGt(calls, 6, "the grading was not really split");
        assertEq(_gradedLogs(), oneCall, "pieces and one call disagree");
    }

    /// Invariant G16: a run can stop between two beats. The memory the chip held is carried to the
    /// next call, so the answer is the same wherever it stops.
    function test_Pieces_CarryAChipsMemoryAcrossCalls() public {
        uint256 id = _pay(learner, _sampledMemoryLesson(), Chips.memoryBit());
        _reachSeed(id, SEED_HASH);
        uint256 start = vm.snapshotState();

        // What one whole grading uses. A call sent less than that can never finish in one go,
        // because the Grader also wants its reserves on hand, so every level below splits.
        uint256 before = gasleft();
        grader.grade(id);
        uint256 whole = before - gasleft();
        vm.revertToState(start);

        uint256 stoppedHoldingOne;
        for (uint256 gas = whole / 2; gas <= whole; gas += whole / 20) {
            uint256 calls;
            while (_status(id) == Grader.Status.Waiting || _status(id) == Grader.Status.Running) {
                (bool ok,) = address(grader).call{gas: gas}(abi.encodeCall(Grader.grade, (id)));
                assertTrue(ok, "a piece reverted");
                uint256 beat = grader.chip(id).beatsDone;
                // After beats 4 to 7 of the run the bit holds a one, which only the carry can remember.
                if (beat >= 4 && beat <= 7) ++stoppedHoldingOne;
                ++calls;
            }
            assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "split grading failed a correct memory bit");
            assertGt(calls, 1, "this gas level did not split the grading");
            vm.revertToState(start);
        }
        assertGt(stoppedHoldingOne, 3, "no call stopped while the bit held a one");
    }

    function _aHashThatCatches(uint256 id) internal view returns (bytes32 blockHash) {
        LessonBook.Lesson memory l = book.lesson(adderLesson);
        for (uint256 i = 0;; ++i) {
            blockHash = keccak256(abi.encode("catching", i));
            // Caught late, so the failing call is not the first piece.
            for (uint256 test = l.fixedTests; test < l.tests; ++test) {
                bool wrongHere = _wrongOn(_adderInput(_sampledRun(id, blockHash, test, l)));
                if (wrongHere && test < 18) break;
                if (wrongHere) return blockHash;
            }
        }
    }

    /// A digest of every Graded event recorded, in order.
    function _gradedLogs() internal view returns (bytes32 digest) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].topics[0] == Graded.selector) {
                digest = keccak256(abi.encode(digest, logs[i].topics, logs[i].data));
            }
        }
    }

    // ---------------------------------------------------------------- G13: retired lessons

    /// Invariant G13: retiring a lesson stops new chips and changes nothing else. A chip already
    /// waiting is still graded.
    function test_Retire_DoesNotStopAChipAlreadySubmitted() public {
        uint256 id = _referenceAdder(learner);
        vm.prank(operator);
        book.retire(adderLesson);
        assertEq(uint8(_gradeSampled(id)), uint8(Grader.Status.Passed), "graded after its lesson was retired");
    }

    // ---------------------------------------------------------------- G14: the copy marker

    /// Invariant G14: the first chip of a design is recorded once; every later identical chip
    /// points to it, and is still graded and credited. Copies are marked, not blocked.
    function test_Copy_ALaterIdenticalChipPointsToTheFirst() public {
        uint256 first = _pay(learner, notLesson, Chips.notGate());
        uint256 id = circuits.nextId() + 1;
        vm.expectEmit(address(grader));
        emit Submitted(id, other, notLesson, first);
        uint256 copy = _pay(other, notLesson, Chips.notGate());
        uint256 again = _pay(learner, notLesson, Chips.notGate());

        assertEq(grader.sameDesignAs(first), 0, "the first is the first");
        assertEq(grader.sameDesignAs(copy), first, "the copy points to it");
        assertEq(grader.sameDesignAs(again), first, "so does the maker's own second chip");
        assertEq(grader.firstOfDesign(notLesson, grader.designOf(copy)), first, "one first per design in a lesson");
        assertEq(grader.designOf(copy), grader.designOf(first), "same design");

        assertEq(grader.passedBy(copy), other, "a copy still passes");
        assertEq(credential.ownerOf(credential.tokenOf(other, notLesson)), other, "and still earns a credential");
        assertEq(grader.passesOf(other)[0].sameDesignAs, first, "but its pass record says what it is");
    }

    function test_Copy_ADifferentDesignIsNotMarked() public {
        uint256 first = _pay(learner, notLesson, Chips.notGate());

        // The same function from three gates is a different design.
        Netlist.Chip memory longer = Netlist.start(1);
        longer.inv(longer.inv(longer.inv(longer.pin(0))));
        uint256 different = _pay(other, notLesson, longer);
        assertEq(grader.sameDesignAs(different), 0, "one more gate is a new design");
        assertTrue(grader.designOf(different) != grader.designOf(first), "designs differ");

        // The same bytes with different pins are a different design.
        uint256 otherPins = _pay(other, andLesson, _sameBytesTwoInputs());
        assertEq(grader.sameDesignAs(otherPins), 0, "not marked");
        assertTrue(grader.designOf(otherPins) != grader.designOf(first), "pins are part of the design");
    }

    function _sameBytesTwoInputs() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        c.nl = hex"00000002000002";
        c.nands = 1;
    }

    /// Invariant G14: the marker compares chips within one lesson. The same design sent to two
    /// lessons is the first of its design in each; a later identical chip in the same lesson is
    /// marked, whatever the earlier one's result was.
    function test_Copy_IsMarkedWithinALessonOnlyAndAfterAFail() public {
        uint256 failed = _pay(learner, andLesson, Chips.orGate());
        assertEq(uint8(_status(failed)), uint8(Grader.Status.Failed), "OR fails the AND lesson");

        uint256 orLesson = _addStandalone(Course.OR);
        uint256 elsewhere = _pay(other, orLesson, Chips.orGate());
        assertEq(uint8(_status(elsewhere)), uint8(Grader.Status.Passed), "OR passes the OR lesson");
        assertEq(grader.designOf(elsewhere), grader.designOf(failed), "the same design");
        assertEq(grader.sameDesignAs(elsewhere), 0, "but in another lesson, so it is not marked");
        assertEq(grader.firstOfDesign(orLesson, grader.designOf(elsewhere)), elsewhere, "the OR lesson's own first");

        uint256 again = _pay(other, andLesson, Chips.orGate());
        assertEq(uint8(_status(again)), uint8(Grader.Status.Failed), "OR fails the AND lesson again");
        assertEq(grader.sameDesignAs(again), failed, "marked against the earlier chip of its lesson, which failed");

        uint256 copy = _pay(stranger, orLesson, Chips.orGate());
        assertEq(grader.sameDesignAs(copy), elsewhere, "marked against the first in the OR lesson");
        assertEq(grader.passesOf(stranger)[0].sameDesignAs, elsewhere, "and its pass record says so");
    }

    /// Invariant G14: two makers who wire the same adder from their own full adders have different
    /// netlist bytes, because each names their own chips. The marker still sees one design.
    function test_Copy_SeesThroughReusedChips() public {
        uint256 firstAdder = _referenceAdder(learner);
        uint256 copiedAdder = _referenceAdder(other);
        assertTrue(
            keccak256(circuits.netlist(firstAdder)) != keccak256(circuits.netlist(copiedAdder)), "bytes differ"
        );
        assertEq(grader.sameDesignAs(copiedAdder), firstAdder, "same design, reused chips and all");

        // An adder wired the same way around a different full adder is a different design.
        address third = makeAddr("third");
        uint256 fullAdder = _pay(third, fullAdderLesson, _fullAdderWithAnIdleGate());
        assertEq(uint8(_status(fullAdder)), uint8(Grader.Status.Passed), "padded full adder passes");
        uint256 differentInside = _pay(third, adderLesson, Chips.adder4(address(circuits), fullAdder));
        assertEq(grader.sameDesignAs(differentInside), 0, "a different chip inside is a different design");
    }

    function _fullAdderWithAnIdleGate() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(3);
        c.nand(c.pin(0), c.pin(0));
        uint24 n1 = c.nand(c.pin(0), c.pin(1));
        uint24 n2 = c.nand(c.pin(0), n1);
        uint24 n3 = c.nand(c.pin(1), n1);
        uint24 x = c.nand(n2, n3);
        uint24 n4 = c.nand(x, c.pin(2));
        uint24 n5 = c.nand(x, n4);
        uint24 n6 = c.nand(c.pin(2), n4);
        c.nand(n5, n6);
        c.nand(n1, n4);
    }

    // ---------------------------------------------------------------- G15: the record

    /// Invariant G15: a lesson graded inside the tape-out grades chips in the order they arrive, so
    /// its record moves only to a passing chip with strictly fewer gates.
    function test_Record_MovesOnlyToAStrictlySmallerPassingChip() public {
        uint256 lessonId = _roomyAndLesson();
        uint256 big = _pay(learner, lessonId, _function2(8));
        Grader.Record memory record = grader.recordOf(lessonId);
        assertEq(record.circuitId, big, "first pass holds the record");
        assertEq(record.holder, learner, "holder");
        assertEq(record.gates, 6, "gates");

        // Same size, different wiring: a tie leaves the earlier holder in place.
        Netlist.Chip memory tie = Netlist.start(2);
        tie.inv(tie.inv(tie.inv(tie.inv(tie.pin(0)))));
        tie.and2(tie.pin(0), tie.pin(1));
        _pay(other, lessonId, tie);
        assertEq(grader.recordOf(lessonId).circuitId, big, "a tie does not move the record");

        // Smaller but wrong: a failed chip never holds a record.
        Netlist.Chip memory wrong = Netlist.start(2);
        wrong.nand(wrong.pin(0), wrong.pin(1));
        _pay(other, lessonId, wrong);
        assertEq(grader.recordOf(lessonId).circuitId, big, "a failed chip does not move the record");

        uint256 id = circuits.nextId() + 1;
        vm.expectEmit(address(grader));
        emit RecordSet(lessonId, id, other, 2);
        _pay(other, lessonId, Chips.andGate());
        record = grader.recordOf(lessonId);
        assertEq(record.circuitId, id, "two gates beat six");
        assertEq(record.holder, other, "new holder");

        _pay(learner, lessonId, _function2(8));
        assertEq(grader.recordOf(lessonId).circuitId, id, "a larger chip does not take it back");
    }

    /// Invariant G15: a copy never takes a record, even when it is graded before the chip it copies.
    function test_Record_NeverGoesToACopy() public {
        uint256 holder42 = _referenceAdder(learner);
        _gradeSampled(holder42);
        assertEq(grader.recordOf(adderLesson).gates, 42, "the reference adder holds the record at 42 gates");

        address first = makeAddr("first");
        uint256 original = _pay(first, adderLesson, Chips.adder4Flat());
        uint256 copy = _pay(other, adderLesson, Chips.adder4Flat());
        assertEq(grader.sameDesignAs(copy), original, "marked as a copy at tape-out");

        _reachSeed(copy, SEED_HASH);
        vm.setBlockhash(grader.chip(original).seedBlock, SEED_HASH);
        assertEq(uint8(grader.grade(copy)), uint8(Grader.Status.Passed), "the copy passes first");
        assertEq(grader.recordOf(adderLesson).circuitId, holder42, "and the record does not move to it");

        assertEq(uint8(grader.grade(original)), uint8(Grader.Status.Passed), "the original passes");
        assertEq(grader.recordOf(adderLesson).circuitId, original, "and takes the record at 36 gates");
        assertEq(grader.recordOf(adderLesson).holder, first, "for the maker who submitted the design first");
    }

    /// Invariant G15: two different designs with as many gates, in a lesson that samples. The later
    /// submission is graded first and takes the empty record; when the earlier one passes, the
    /// record moves to it. The holder is the first to submit, not the first to be graded.
    function test_Record_ATieGoesToTheEarlierSubmission() public {
        address first = makeAddr("first");
        uint256 original = _pay(first, adderLesson, Chips.adder4Flat());
        uint256 swapped = _pay(other, adderLesson, _swapFirstNandInputs(Chips.adder4Flat()));
        assertTrue(keccak256(circuits.netlist(swapped)) != keccak256(circuits.netlist(original)), "bytes differ");
        assertEq(grader.sameDesignAs(swapped), 0, "so it is its own design");
        assertEq(grader.chip(original).gates, 36, "the flat adder");
        assertEq(grader.chip(swapped).gates, 36, "as many gates");

        _reachSeed(swapped, SEED_HASH);
        vm.setBlockhash(grader.chip(original).seedBlock, SEED_HASH);
        vm.expectEmit(address(grader));
        emit RecordSet(adderLesson, swapped, other, 36);
        assertEq(uint8(grader.grade(swapped)), uint8(Grader.Status.Passed), "the later chip is graded first");
        assertEq(grader.recordOf(adderLesson).circuitId, swapped, "and takes the empty record");

        vm.expectEmit(address(grader));
        emit RecordSet(adderLesson, original, first, 36);
        assertEq(uint8(grader.grade(original)), uint8(Grader.Status.Passed), "the earlier chip passes");
        Grader.Record memory record = grader.recordOf(adderLesson);
        assertEq(record.circuitId, original, "the tie goes to the earlier submission");
        assertEq(record.holder, first, "and to its maker");
    }

    /// The same chip with the two inputs of its first NAND swapped: the same gates, other bytes.
    function _swapFirstNandInputs(Netlist.Chip memory c) internal pure returns (Netlist.Chip memory) {
        for (uint256 i = 1; i <= 3; ++i) {
            (c.nl[i], c.nl[i + 3]) = (c.nl[i + 3], c.nl[i]);
        }
        return c;
    }

    function _roomyAndLesson() internal returns (uint256 lessonId) {
        (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(Course.AND);
        l.maxParts = 24;
        l.maxGates = 24;
        l.maxNetlistBytes = 168;
        vm.startPrank(operator);
        lessonId = book.addLesson("AND gate with room", l, tests, new uint256[](0));
        fab.setPrice(lessonId, PRICE);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- passes (CR1, CR3)

    /// Invariant CR1: a second pass of the same lesson earns no second credential, and the pass
    /// record keeps the first chip.
    function test_Pass_SecondPassOfALessonEarnsNoSecondCredential() public {
        uint256 first = _pay(learner, notLesson, Chips.notGate());
        Netlist.Chip memory longer = Netlist.start(1);
        longer.inv(longer.inv(longer.inv(longer.pin(0))));
        uint256 second = _pay(learner, notLesson, longer);

        assertEq(grader.passedBy(second), learner, "the second chip passed too");
        assertEq(grader.passOf(learner, notLesson), first, "the pass record keeps the first chip");
        assertEq(credential.balanceOf(learner), 1, "one credential");
        assertEq(grader.passesOf(learner).length, 1, "one entry in the pass list");
    }

    /// Invariant CR3: a pass record holds what a stranger needs to rerun it.
    function test_PassesOf_HoldsWhatAStrangerNeedsToCheckAgain() public {
        _pay(learner, notLesson, Chips.notGate());
        uint256 adder = _referenceAdder(learner);
        uint256 seedBlock = grader.chip(adder).seedBlock;
        _gradeSampled(adder);

        Grader.Pass[] memory passes = grader.passesOf(learner);
        assertEq(passes.length, 3, "NOT, full adder, adder");
        assertEq(passes[0].lessonId, notLesson, "in the order passed");
        assertEq(passes[0].seedBlock, 0, "every run checked: no seed");
        assertEq(passes[0].testsRun, 2, "tests run");
        assertEq(passes[2].lessonId, adderLesson, "adder last");
        assertEq(passes[2].circuitId, adder, "chip");
        assertEq(passes[2].seedBlock, seedBlock, "seed block");
        assertEq(passes[2].testsRun, 24, "tests run");
        assertEq(passes[2].gates, 42, "gates");
        assertEq(grader.passesOf(stranger).length, 0, "nothing for a stranger");
    }
}
