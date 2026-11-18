// Attacks that try to earn a Sillu credential without doing the work (attacker goal 1; G1 to G3, G6, G8 to G15, L1), carried out against the live LessonBook, Fab, Grader and Credential in a fork with the floats funded. Every test asserts that the attack is refused, except the two named test_Trusted_ and test_Documented_, which carry out what the threat model already says a trusted block producer or a retired lesson allows and assert exactly that. Not covered here: wrong ALUs and computers other than the ones built below (each is the maker's own passed chip with one output flipped on chosen inputs, so it shows how a wrong chip is graded, not a credential earned by it, which the wrong 4-bit adder shows), and anything that needs a block hash the test did not set, since a fork produces no blocks.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {AttackFixture} from "./AttackFixture.t.sol";
import {LessonBook} from "../../src/LessonBook.sol";
import {Grader} from "../../src/Grader.sol";
import {Fab} from "../../src/Fab.sol";
import {ICircuits, ITransistors} from "../../src/interfaces/ITapeOut.sol";
import {Course} from "../../script/course/Course.sol";
import {Netlist} from "../../script/course/Netlist.sol";
import {Chips} from "../../script/course/Chips.sol";
import {CourseOrder} from "../CourseOrder.sol";

/// A maker that is a contract: it tapes out through the Fab and can try to grade in the same call.
contract ContractLearner {
    Fab internal immutable fab;
    Grader internal immutable grader;

    constructor(Fab fab_, Grader grader_) {
        fab = fab_;
        grader = grader_;
    }

    function make(uint256 lessonId, bytes calldata netlist, uint32 nIn, uint32 nOut) external payable returns (uint256) {
        return fab.tapeOut{value: msg.value}(lessonId, netlist, nIn, nOut);
    }

    /// Tapes out, then asks for the grade before the transaction ends. Returns what grade answered.
    function makeAndGrade(uint256 lessonId, bytes calldata netlist, uint32 nIn, uint32 nOut)
        external
        payable
        returns (uint256 id, bool graded, bytes memory answer)
    {
        id = fab.tapeOut{value: msg.value}(lessonId, netlist, nIn, nOut);
        (graded, answer) = address(grader).call(abi.encodeCall(Grader.grade, (id)));
    }

    fallback() external {
        revert("a Sillu contract called its maker");
    }
}

contract CredentialsAttackTest is AttackFixture {
    using Netlist for Netlist.Chip;

    function setUp() public {
        _enterFork();
        _fundFloats();
    }

    // ---------------------------------------------------------------- wrong chips

    /// A full adder with its two outputs the wrong way round.
    function _swappedFullAdder() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(3);
        uint24 n1 = c.nand(c.pin(0), c.pin(1));
        uint24 x = c.nand(c.nand(c.pin(0), n1), c.nand(c.pin(1), n1));
        uint24 n4 = c.nand(x, c.pin(2));
        uint24 n5 = c.nand(x, n4);
        uint24 n6 = c.nand(c.pin(2), n4);
        c.nand(n1, n4);
        c.nand(n5, n6);
    }

    /// A 4-bit adder with every gate written out, whose carry out is flipped whenever `flip` is one.
    /// `kind` 0: flip when a1 is 1 and a0 is 0, a quarter of all inputs and none of the lesson's
    /// eight chosen cases. `kind` 1: flip only when all nine inputs are 1, which is one of the chosen
    /// cases and nothing else.
    function _flippedAdder(uint256 kind) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(9);
        uint24 carry = c.pin(8);
        uint24[4] memory n5;
        uint24[4] memory n6;
        uint24 lastN1;
        uint24 lastN4;
        for (uint256 i = 0; i < 4; i++) {
            uint24 n1 = c.nand(c.pin(i), c.pin(4 + i));
            uint24 x = c.nand(c.nand(c.pin(i), n1), c.nand(c.pin(4 + i), n1));
            uint24 n4 = c.nand(x, carry);
            n5[i] = c.nand(x, n4);
            n6[i] = c.nand(carry, n4);
            if (i < 3) carry = c.nand(n1, n4);
            else (lastN1, lastN4) = (n1, n4);
        }
        uint24 cout = c.nand(lastN1, lastN4);
        uint24 flip;
        if (kind == 0) {
            flip = c.and2(c.pin(1), c.inv(c.pin(0)));
        } else {
            flip = c.pin(0);
            for (uint256 i = 1; i < 9; i++) {
                flip = c.and2(flip, c.pin(i));
            }
        }
        uint24 both = c.nand(cout, flip);
        uint24 x2 = c.nand(cout, both);
        uint24 x3 = c.nand(flip, both);
        for (uint256 i = 0; i < 4; i++) {
            c.nand(n5[i], n6[i]);
        }
        c.nand(x2, x3);
    }

    function _quarterWrong(uint256 input) internal pure returns (bool) {
        return input & 3 == 2;
    }

    /// The nine input bits of a stored run of lesson 8.
    function _adderInputs(bytes memory table, uint256 run) internal pure returns (uint256) {
        return uint8(table[3 * run]) | (uint256(uint8(table[3 * run + 1])) << 8);
    }

    /// Whether a block hash makes lesson 8's sixteen sampled runs miss every input the
    /// quarter-wrong adder gets wrong, by the rule published in ARCHITECTURE.md.
    function _missesEveryWrongInput(bytes memory table, uint256 circuitId, bytes32 blockHash, LessonBook.Lesson memory l)
        internal
        pure
        returns (bool)
    {
        bytes32 seed = keccak256(abi.encode(blockHash, circuitId));
        for (uint256 test = l.fixedTests; test < l.tests; ++test) {
            uint256 run = l.fixedTests + uint256(keccak256(abi.encode(seed, test))) % (l.runs - l.fixedTests);
            if (_quarterWrong(_adderInputs(table, run))) return false;
        }
        return true;
    }

    /// G6 on the live tables: for every one of the 16 lessons of the course, at the ids it uses now,
    /// a chip with the right pins that answers all ones, and one that answers all zeros, fails. No
    /// lesson has a table a constant passes, and none of the 32 wrong chips earns a credential.
    function test_Wrong_AConstantChipFailsEveryLiveLesson() public {
        _passCourse(attacker, Course.ALU);
        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        uint256 issued = credential.issued();
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            LessonBook.Lesson memory l = book.lesson(lessons[k]);
            for (uint256 ones = 0; ones < 2; ++ones) {
                uint256 id = _pay(attacker, lessons[k], ones == 1 ? _allOnes(l.nIn, l.nOut) : _allZeros(l.nIn, l.nOut));
                Grader.Status status = _status(id);
                if (status == Grader.Status.Waiting) status = _gradeSampled(id);
                assertEq(uint8(status), uint8(Grader.Status.Failed), string.concat("a constant chip passed ", Course.name(k)));
                assertEq(grader.passedBy(id), address(0), "a failed chip passed for someone");
            }
        }
        assertEq(credential.issued(), issued, "a wrong chip earned a credential");
        assertEq(grader.passOf(attacker, lessons[Course.SILLU4]), 0, "the computer lesson passed without a computer");
        assertEq(credential.tokenOf(attacker, lessons[Course.SILLU4]), 0, "a computer credential without a computer");
    }

    /// G3 and G6: the lesson's chosen cases are always run. An adder wrong on exactly one of them
    /// fails whatever the block hash, over 25 hashes.
    function test_Wrong_AChipWrongOnOneChosenCaseNeverPasses() public {
        _passCourse(attacker, 7);
        for (uint256 i = 0; i < 25; ++i) {
            uint256 id = _pay(attacker, Course.ADDER4, _flippedAdder(1));
            _reachSeed(id, keccak256(abi.encode("any hash", i)));
            assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Failed), "a chip wrong on a chosen case passed");
        }
        assertEq(grader.passOf(attacker, Course.ADDER4), 0, "no pass");
    }

    /// G6: the published odds are the real odds. An adder wrong on a quarter of all inputs and right
    /// on the eight chosen cases should pass with chance (376/504)^16, 0.92 percent. Over 4,000
    /// block hashes the share that would pass it is counted with the published rule, and 30 of the
    /// chips are then really graded: each lives or dies exactly as the rule said.
    function test_Wrong_AQuarterWrongAdderPassesNoMoreOftenThanPublished() public {
        _passCourse(attacker, 7);
        LessonBook.Lesson memory l = book.lesson(Course.ADDER4);
        bytes memory table = book.rowsOf(Course.ADDER4);
        uint256 nextChip = circuits.nextId() + 1;

        uint256 lucky;
        for (uint256 i = 0; i < 4000; ++i) {
            if (_missesEveryWrongInput(table, nextChip, keccak256(abi.encode("hash", i)), l)) ++lucky;
        }
        console.log("block hashes out of 4000 that pass a quarter-wrong adder:", lucky);
        assertLt(lucky, 80, "passes more than twice as often as the published 0.92 percent");

        uint256 passed;
        for (uint256 i = 0; i < 30; ++i) {
            uint256 id = _pay(attacker, Course.ADDER4, _flippedAdder(0));
            bytes32 blockHash = keccak256(abi.encode("graded", i));
            bool predicted = _missesEveryWrongInput(table, id, blockHash, l);
            _reachSeed(id, blockHash);
            Grader.Status status = grader.grade(id);
            assertEq(uint8(status), uint8(predicted ? Grader.Status.Passed : Grader.Status.Failed), "not what the published rule says");
            if (status == Grader.Status.Passed) ++passed;
        }
        assertLe(passed, 3, "a quarter-wrong adder passed far more often than published");
    }

    /// The threat model trusts X Layer's block producer, and this is what that trust is worth. A
    /// producer free to pick the hash of the block after a tape-out needs about 110 tries, done off
    /// chain in a blink, to pass an adder that is wrong on a quarter of all inputs.
    function test_Trusted_BlockProducerCanPassAQuarterWrongAdder() public {
        _passCourse(attacker, 7);
        LessonBook.Lesson memory l = book.lesson(Course.ADDER4);
        bytes memory table = book.rowsOf(Course.ADDER4);
        uint256 id = _pay(attacker, Course.ADDER4, _flippedAdder(0));

        uint256 tries;
        bytes32 chosen;
        for (;; ++tries) {
            chosen = keccak256(abi.encode("ground block hash", tries));
            if (_missesEveryWrongInput(table, id, chosen, l)) break;
        }
        console.log("block hashes a producer had to try:", tries + 1);

        _reachSeed(id, chosen);
        assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Passed), "the chosen hash did not pass the chip");
        assertEq(grader.passOf(attacker, Course.ADDER4), id, "a credential for an adder wrong on 128 of 512 inputs");
        assertEq(uint8(circuits.eval(id, hex"0200")[0]), 0x12, "2 + 0 with no carry in, and the chip reports a carry out");
    }

    /// The maker's own passed ALU, with its carry flag output flipped whenever the low three bits
    /// of a are 101: one input in eight, and none of the lesson's eight chosen cases.
    function _flippedAlu(uint256 aluId) internal view returns (Netlist.Chip memory c) {
        c = Netlist.start(12);
        uint24[] memory ins = new uint24[](12);
        for (uint256 i = 0; i < 12; i++) {
            ins[i] = c.pin(i);
        }
        uint24 out = c.ref(address(circuits), aluId, ins, 5);
        uint24 flip = c.and2(c.and2(c.pin(0), c.pin(2)), c.inv(c.pin(1)));
        _reEmitWithLastFlipped(c, out, 5, flip);
    }

    /// The maker's own passed Sillu-4, with its carry flag output flipped on every beat whose
    /// instruction is exactly `instruction`. The machine inside is untouched, so only those beats
    /// answer wrongly.
    function _flippedComputer(uint256 cpuId, uint256 instruction) internal view returns (Netlist.Chip memory c) {
        c = Netlist.start(7);
        uint24[] memory ins = new uint24[](7);
        for (uint256 i = 0; i < 7; i++) {
            ins[i] = c.pin(i);
        }
        uint24 out = c.ref(address(circuits), cpuId, ins, 9);
        uint24 flip = Netlist.HIGH;
        for (uint256 i = 0; i < 7; i++) {
            flip = c.and2(flip, (instruction >> i) & 1 == 1 ? c.pin(i) : c.inv(c.pin(i)));
        }
        _reEmitWithLastFlipped(c, out, 9, flip);
    }

    /// Ends a chip with the `n` signals from `first` as its outputs, the last of them flipped
    /// whenever `flip` is one.
    function _reEmitWithLastFlipped(Netlist.Chip memory c, uint24 first, uint256 n, uint24 flip) internal pure {
        uint24 last = first + uint24(n - 1);
        uint24 both = c.nand(last, flip);
        uint24 x2 = c.nand(last, both);
        uint24 x3 = c.nand(flip, both);
        uint24[] memory once = new uint24[](n - 1);
        for (uint256 i = 0; i < n - 1; i++) {
            once[i] = c.inv(first + uint24(i));
        }
        for (uint256 i = 0; i < n - 1; i++) {
            c.inv(once[i]);
        }
        c.nand(x2, x3);
    }

    /// G6 for the ALU lesson: an ALU wrong on one input in eight and right on the eight chosen
    /// cases should pass with chance (1784/2040)^16, 11.7 percent. Over 4,000 block hashes the
    /// share that would pass it is counted with the published rule, and 24 of the chips are really
    /// graded: each lives or dies exactly as the rule said.
    function test_Wrong_AnEighthWrongAluPassesNoMoreOftenThanPublished() public {
        uint256[17] memory ids = _passCourse(attacker, Course.ALU);
        uint256 alu = CourseOrder.lessonIds(book)[Course.ALU];
        LessonBook.Lesson memory l = book.lesson(alu);
        bytes memory table = book.rowsOf(alu);

        uint256 lucky;
        for (uint256 i = 0; i < 4000; ++i) {
            if (_aluMissesEveryWrongInput(table, 1, keccak256(abi.encode("hash", i)), l)) ++lucky;
        }
        console.log("block hashes out of 4000 that pass an eighth-wrong ALU:", lucky);
        assertLt(lucky, 4000 * 16 / 100, "passes far more often than the published 11.7 percent");
        assertGt(lucky, 4000 * 8 / 100, "the sample is not what the published rule predicts");

        uint256 passed;
        for (uint256 i = 0; i < 24; ++i) {
            uint256 id = _pay(attacker, alu, _flippedAlu(ids[Course.ALU]));
            bytes32 blockHash = keccak256(abi.encode("graded", i));
            bool predicted = _aluMissesEveryWrongInput(table, id, blockHash, l);
            _reachSeed(id, blockHash);
            Grader.Status status = grader.grade(id);
            assertEq(uint8(status), uint8(predicted ? Grader.Status.Passed : Grader.Status.Failed), "not what the published rule says");
            if (status == Grader.Status.Passed) ++passed;
        }
        console.log("eighth-wrong ALU chips of 24 that passed:", passed);
        assertLe(passed, 9, "an eighth-wrong ALU passed far more often than published");
    }

    function _aluMissesEveryWrongInput(bytes memory table, uint256 circuitId, bytes32 blockHash, LessonBook.Lesson memory l)
        internal
        pure
        returns (bool)
    {
        bytes32 seed = keccak256(abi.encode(blockHash, circuitId));
        for (uint256 test = l.fixedTests; test < l.tests; ++test) {
            uint256 run = l.fixedTests + uint256(keccak256(abi.encode(seed, test))) % (l.runs - l.fixedTests);
            if (uint8(table[3 * run]) & 7 == 5) return false;
        }
        return true;
    }

    /// G6 for the Sillu-4 lesson, whose published odds are the weakest in the course: a computer
    /// right on both chosen programs and wrong on a share p of the 30 recorded random ones passes
    /// with chance 1 - p. The instruction picked here is run by none of the two chosen programs and
    /// by as many of the random ones as any instruction is; the chip answers wrongly on every beat
    /// that runs it. Three block hashes that draw a program without it and three that draw one with
    /// it are found with the published rule, and the six chips are graded: three pass, three fail.
    function test_Wrong_AComputerWrongOnOneInstructionPassesExactlyAsPublished() public {
        uint256[17] memory ids = _passCourse(attacker, Course.SILLU4);
        uint256 computer = CourseOrder.lessonIds(book)[Course.SILLU4];
        bytes memory table = book.rowsOf(computer);
        (uint256 instruction, uint256 programsHit) = _instructionOnlyRandomProgramsRun(table);
        console.log("instruction no chosen program runs:", instruction);
        console.log("  random programs of 30 that run it:", programsHit);
        console.log("  published chance to pass, in percent:", (30 - programsHit) * 100 / 30);
        assertGt(programsHit, 0, "no instruction is left untested by the chosen programs");

        uint256 passes;
        uint256 fails;
        uint256 tried;
        while (passes < 3 || fails < 3) {
            uint256 id = circuits.nextId() + 1;
            bytes32 blockHash;
            bool hit;
            for (;; ++tried) {
                blockHash = keccak256(abi.encode("drawn hash", tried));
                uint256 program = 2 + uint256(keccak256(abi.encode(keccak256(abi.encode(blockHash, id)), uint256(2)))) % 30;
                hit = _programRuns(table, program, instruction);
                if (hit ? fails < 3 : passes < 3) break;
            }
            ++tried;
            assertEq(_pay(attacker, computer, _flippedComputer(ids[Course.SILLU4], instruction)), id, "chip id");
            _reachSeed(id, blockHash);
            Grader.Status status = grader.grade(id);
            assertEq(uint8(status), uint8(hit ? Grader.Status.Failed : Grader.Status.Passed), "not what the published rule says");
            if (hit) ++fails;
            else ++passes;
        }
        console.log("block hashes looked at to find three that pass and three that fail:", tried);
    }

    /// The instruction that the most random programs run among those no chosen program runs.
    function _instructionOnlyRandomProgramsRun(bytes memory table) internal pure returns (uint256 best, uint256 bestCount) {
        for (uint256 x = 0; x < 128; ++x) {
            if (_programRuns(table, 0, x) || _programRuns(table, 1, x)) continue;
            uint256 count;
            for (uint256 p = 2; p < 32; ++p) {
                if (_programRuns(table, p, x)) ++count;
            }
            if (count > bestCount) (best, bestCount) = (x, count);
        }
    }

    /// Whether a stored program of the Sillu-4 lesson feeds the machine `instruction` on any of its 16 beats.
    function _programRuns(bytes memory table, uint256 program, uint256 instruction) internal pure returns (bool) {
        for (uint256 beat = 0; beat < 16; ++beat) {
            if (uint8(table[3 * (program * 16 + beat)]) == instruction) return true;
        }
        return false;
    }

    // ---------------------------------------------------------------- the seed (G1, G3)

    /// G1: a maker cannot see its tests before its chip is fixed. A contract that tapes out a
    /// sampled lesson and asks for the grade in the same transaction, or in the next block, gets
    /// nothing; the seed is the hash of a block that does not exist yet.
    function test_Seed_CannotBeHadInTheTapeOutTransactionOrTheNextBlock() public {
        ContractLearner maker = new ContractLearner(fab, grader);
        uint256[17] memory ids;
        vm.deal(address(this), 1 ether);
        for (uint256 k = 1; k <= 7; ++k) {
            Netlist.Chip memory chip = Course.referenceChip(k, address(circuits), ids);
            ids[k] = maker.make{value: fab.priceOf(k)}(k, chip.nl, chip.nIn, _nOut(k));
            assertEq(grader.passedBy(ids[k]), address(maker), "a contract maker passes like any other");
        }

        Netlist.Chip memory adder = Chips.adder4(address(circuits), ids[7]);
        uint256 tapeOutBlock = block.number;
        (uint256 id, bool graded, bytes memory answer) =
            maker.makeAndGrade{value: fab.priceOf(8)}(8, adder.nl, adder.nIn, 5);
        assertFalse(graded, "graded inside its own tape-out transaction");
        assertEq(_selector(answer), Grader.SeedNotReady.selector, "refused for another reason");
        assertEq(grader.chip(id).seedBlock, tapeOutBlock + 1, "the seed block is the block after the tape-out");

        vm.roll(tapeOutBlock + 1);
        vm.expectRevert(abi.encodeWithSelector(Grader.SeedNotReady.selector, tapeOutBlock + 1));
        grader.grade(id);
        assertEq(uint8(_status(id)), uint8(Grader.Status.Waiting), "still waiting");
    }

    // ---------------------------------------------------------------- lineage (G2, G9, G10, G12)

    function test_Submit_OnlyTheFabReachesTheGrader() public {
        address[4] memory callers = [attacker, operator, relay, address(circuits)];
        for (uint256 i = 0; i < callers.length; ++i) {
            vm.prank(callers[i]);
            vm.expectRevert(Grader.OnlyFab.selector);
            grader.submit(19, hex"00000002000002");
        }
    }

    /// G12: nobody skips ahead, and another wallet's passes count for nothing.
    function test_Required_SkippingAheadIsRefusedForEveryLesson() public {
        uint256 bemBefore = bem.balanceOf(address(fab));
        uint256 offered;
        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        for (uint256 k = 2; k <= Course.LESSONS; ++k) {
            LessonBook.Lesson memory l = book.lesson(lessons[k]);
            offered += fab.priceOf(lessons[k]);
            bytes memory reason = _payRefused(attacker, lessons[k], _allOnes(l.nIn, l.nOut));
            assertEq(_selector(reason), Grader.MissingRequiredLesson.selector, string.concat("skipped into ", Course.name(k)));
        }
        assertEq(bem.balanceOf(address(fab)), bemBefore, "a refused chip spent the float");
        assertEq(attacker.balance, offered, "a refused chip cost the sender its price");
    }

    /// G10: the team's own passed full adder, chip 10, public on chain, cannot be built on by
    /// anyone else, even by a wallet that has bought it.
    function test_Lineage_AnotherMakersPassedChipIsRefusedEvenOnceBought() public {
        uint256 teamFullAdder = grader.passOf(DEPLOYER, Course.FULL_ADDER);
        _passCourse(attacker, 7);
        Netlist.Chip memory adder = Chips.adder4(address(circuits), teamFullAdder);

        bytes memory reason = _payRefused(attacker, Course.ADDER4, adder);
        assertEq(reason, abi.encodeWithSelector(Grader.ReuseNotPassedByMaker.selector, teamFullAdder), "reused another maker's chip");

        address holder = circuits.ownerOf(teamFullAdder);
        vm.prank(holder);
        circuits.transferFrom(holder, attacker, teamFullAdder);
        assertEq(circuits.ownerOf(teamFullAdder), attacker, "the attacker now holds the chip");
        reason = _payRefused(attacker, Course.ADDER4, adder);
        assertEq(reason, abi.encodeWithSelector(Grader.ReuseNotPassedByMaker.selector, teamFullAdder), "a bought chip earned credit");
        assertEq(grader.passedBy(teamFullAdder), DEPLOYER, "credit stays with the maker");
    }

    /// G2 and G10: a correct full adder taped out straight on the Sillu processor, around the Fab,
    /// is a chip the Grader has never heard of.
    function test_Lineage_AChipMadeAroundTheFabIsRefused() public {
        _passCourse(attacker, 7);
        uint256 direct = _tapeOutAroundTheFab(attacker, Chips.fullAdder(), 2);
        assertEq(circuits.ownerOf(direct), attacker, "the chip exists and is the attacker's");

        bytes memory reason = _payRefused(attacker, Course.ADDER4, Chips.adder4(address(circuits), direct));
        assertEq(reason, abi.encodeWithSelector(Grader.ReuseNotPassedByMaker.selector, direct), "a chip from around the Fab was built on");
        assertEq(fab.makerOf(direct), address(0), "the Fab has no record of it");
        assertEq(uint8(_status(direct)), uint8(Grader.Status.None), "and neither has the Grader");
    }

    /// G10: the maker's own chips count only once they have passed. A failed one and one still
    /// waiting for its grade are both refused.
    function test_Lineage_OwnFailedAndWaitingChipsAreRefused() public {
        uint256[17] memory ids = _passCourse(attacker, 7);
        uint256 failed = _pay(attacker, Course.FULL_ADDER, _swappedFullAdder());
        assertEq(uint8(_status(failed)), uint8(Grader.Status.Failed), "the swapped full adder failed");
        bytes memory reason = _payRefused(attacker, Course.ADDER4, Chips.adder4(address(circuits), failed));
        assertEq(reason, abi.encodeWithSelector(Grader.ReuseNotPassedByMaker.selector, failed), "built on a failed chip");

        uint256 waiting = _pay(attacker, Course.ADDER4, Chips.adder4(address(circuits), ids[7]));
        assertEq(uint8(_status(waiting)), uint8(Grader.Status.Waiting), "the adder waits for its seed");
        reason = _payRefused(attacker, Course.ADDER4, _wrapper(waiting, 9, 5));
        assertEq(reason, abi.encodeWithSelector(Grader.ReuseNotPassedByMaker.selector, waiting), "built on an ungraded chip");
    }

    /// G10: TapeOut itself accepts a reuse of any processor its factory made. The Grader does not:
    /// a full adder on a second, attacker-made processor is refused, and the tape-out with it.
    function test_Lineage_AChipOnAnotherProcessorIsRefused() public {
        _passCourse(attacker, 7);
        uint256 fee = factory.deployFee();
        deal(address(bem), attacker, fee);
        vm.startPrank(attacker);
        bem.approve(address(factory), fee);
        (address foreignParts, address foreignCircuits) = factory.createCPU("Not Sillu", "NOT", "", 1e24, 1);
        vm.stopPrank();

        Netlist.Chip memory fa = Chips.fullAdder();
        uint256 cost = ITransistors(foreignParts).mintPrice() * fa.nands + ITransistors(foreignParts).protocolFee();
        deal(address(bem), attacker, cost);
        vm.deal(attacker, tapeoutFee);
        vm.startPrank(attacker);
        bem.approve(foreignParts, cost);
        ITransistors(foreignParts).mint(0, fa.nands);
        uint256 foreignId = ICircuits(foreignCircuits).tapeout{value: tapeoutFee}(fa.nl, 3, 2);
        vm.stopPrank();

        uint256 chipsBefore = circuits.nextId();
        bytes memory reason = _payRefused(attacker, Course.ADDER4, Chips.adder4(foreignCircuits, foreignId));
        assertEq(reason, abi.encodeWithSelector(Grader.ForeignReuse.selector, foreignCircuits), "built on a foreign processor");
        assertEq(circuits.nextId(), chipsBefore, "the refused chip was undone on the Sillu processor too");
    }

    // ---------------------------------------------------------------- limits and memory (G5)

    /// A memory part in a lesson without memory: refused, and nothing bought stays bought.
    function test_Limits_MemoryInALessonWithoutItIsRefusedAndCostsTheFloatNothing() public {
        Netlist.Chip memory c = Netlist.start(1);
        (, uint256 pos) = c.latch();
        c.drive(pos, c.pin(0));
        c.inv(c.pin(0));
        uint256 bemBefore = bem.balanceOf(address(fab));
        uint256 minted = parts.minted();

        bytes memory reason = _payRefused(attacker, Course.NOT, c);
        assertEq(_selector(reason), Grader.TooMuchMemory.selector, "memory accepted in the NOT lesson");
        assertEq(bem.balanceOf(address(fab)), bemBefore, "the float paid for a refused chip");
        assertEq(parts.minted(), minted, "parts stayed minted");
    }

    // ---------------------------------------------------------------- copies and records (G14, G15)

    /// A7, G14, G15 and L1 together, on the live course: a stranger copies all 16 reference designs
    /// from the public repository. Every copy passes, every one is marked as the same design as the
    /// first chip of that design in its lesson, through reused chips too, and none takes a record.
    /// In the 16 lessons as they went live that first chip is the team's. A lesson nobody has passed
    /// with the reference design yet, as the course revision's lessons are until SeedCourse runs on
    /// them, has no earlier chip: there the copy is itself the first of its design and may take the
    /// empty record, which is asserted and printed. Before the revision there is no such lesson.
    function test_Copy_TheWholeCourseCopiedIsMarkedAndHoldsNoRecord() public {
        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        Grader.Record[17] memory before;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            before[k] = grader.recordOf(lessons[k]);
        }
        uint256[17] memory ids = _passCourse(attacker, Course.LESSONS);
        uint256 firstOfTheirDesign;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            uint256 first = grader.firstOfDesign(lessons[k], grader.designOf(ids[k]));
            if (first == ids[k]) {
                assertEq(grader.sameDesignAs(ids[k]), 0, string.concat(Course.name(k), ": the first of a design marked as a copy"));
                ++firstOfTheirDesign;
                continue;
            }
            if (lessons[k] == k) assertEq(first, grader.passOf(DEPLOYER, k), string.concat(Course.name(k), ": not the team's design"));
            assertEq(grader.sameDesignAs(ids[k]), first, string.concat(Course.name(k), ": a copy was not marked"));
            assertEq(grader.designOf(ids[k]), grader.designOf(first), "same design");
            Grader.Record memory r = grader.recordOf(lessons[k]);
            assertEq(r.circuitId, before[k].circuitId, string.concat(Course.name(k), ": a copy took the record"));
            assertEq(r.holder, before[k].holder, "record holder");
        }
        Grader.Pass[] memory passes = grader.passesOf(attacker);
        assertEq(passes.length, Course.LESSONS, "16 passes");
        uint256 unmarked;
        for (uint256 i = 0; i < passes.length; ++i) {
            if (passes[i].sameDesignAs == 0) ++unmarked;
        }
        assertEq(unmarked, firstOfTheirDesign, "a pass record hides that the chip is a copy");
        console.log("copies that were the first of their design in their lesson:", firstOfTheirDesign);
        if (lessons[Course.REVISED_FIRST] == Course.REVISED_FIRST) {
            assertEq(firstOfTheirDesign, 0, "a lesson of the course as it went live has no team chip of the reference design");
        }
    }

    // ---------------------------------------------------------------- retired lessons (G13)

    /// Grading a chip whose lesson was retired while it waited: the tests are still the tests. A
    /// wrong chip fails, no new chip is taken, and nothing about the lesson has changed.
    function test_Retire_AWaitingWrongChipStillFailsAndNoNewChipIsTaken() public {
        uint256[17] memory ids = _passCourse(attacker, 7);
        uint256 wrong = _pay(attacker, Course.ADDER4, _flippedAdder(1));
        uint256 right = _pay(attacker, Course.ADDER4, Chips.adder4(address(circuits), ids[7]));
        bytes32 tableBefore = keccak256(book.rowsOf(Course.ADDER4));

        vm.prank(book.owner());
        book.retire(Course.ADDER4);

        _reachSeed(wrong, SEED_HASH);
        assertEq(uint8(grader.grade(wrong)), uint8(Grader.Status.Failed), "a wrong chip passed a retired lesson");
        assertEq(uint8(grader.grade(right)), uint8(Grader.Status.Passed), "a chip already submitted is still graded");
        assertEq(keccak256(book.rowsOf(Course.ADDER4)), tableBefore, "retiring changed the tests");

        bytes memory reason = _payRefused(attacker, Course.ADDER4, Chips.adder4(address(circuits), ids[7]));
        assertEq(reason, abi.encodeWithSelector(Fab.LessonRetired.selector, Course.ADDER4), "a retired lesson took a new chip");
    }

    // ---------------------------------------------------------------- once graded, graded (G11)

    /// G11: a chip is graded at most once. A passed chip, a failed one and an expired one each
    /// refuse another grade, from anyone, and none can be submitted again.
    function test_Grade_AFinalChipIsNeverGradedAgain() public {
        _passCourse(attacker, 7);
        uint256 failed = _pay(attacker, Course.ADDER4, _flippedAdder(1));
        _reachSeed(failed, SEED_HASH);
        assertEq(uint8(grader.grade(failed)), uint8(Grader.Status.Failed), "the wrong adder failed");
        uint256 expired = _pay(attacker, Course.ADDER4, _flippedAdder(1));
        vm.roll(grader.chip(expired).seedBlock + 8192);
        assertEq(uint8(grader.grade(expired)), uint8(Grader.Status.Expired), "the ungraded adder expired");
        uint256 passed = grader.passOf(DEPLOYER, 16);

        uint256[3] memory finals = [passed, failed, expired];
        for (uint256 i = 0; i < finals.length; ++i) {
            Grader.Chip memory before = grader.chip(finals[i]);
            vm.setBlockhash(before.seedBlock, keccak256("a kinder hash"));
            vm.store(HISTORY, bytes32(uint256(before.seedBlock) % 8191), keccak256("a kinder hash"));
            vm.prank(attacker);
            vm.expectRevert(abi.encodeWithSelector(Grader.NothingToGrade.selector, finals[i]));
            grader.grade(finals[i]);
            vm.prank(address(fab));
            vm.expectRevert(abi.encodeWithSelector(Grader.AlreadySubmitted.selector, finals[i]));
            grader.submit(finals[i], hex"00000002000002");
            assertEq(keccak256(abi.encode(grader.chip(finals[i]))), keccak256(abi.encode(before)), "a final chip changed");
        }
        assertEq(grader.passOf(attacker, Course.ADDER4), 0, "no pass came of it");
    }
}
