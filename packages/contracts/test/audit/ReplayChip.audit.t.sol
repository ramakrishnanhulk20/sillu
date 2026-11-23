// Audit finding F1: before the course revision, a chip with no memory passed live lesson 12 (Memory bit) by replaying its one fixed run.
// This file shows the revision closes it. On a fork of X Layer, with the revision rehearsed as the operator wallet would sign it and
// lessons 1 to 11 passed first by the published reference chips, the auditor's replay chip is taped out for the new Memory bit under
// 64 block hashes and fails every time: it gives the answer of the always-checked hand-made run and of no drawn run. The file also
// reads every stored run of the new memory bit, register and counter back from the LessonBook and checks that no two expect the same
// answer, which stops every chip that ignores its inputs, not only this one.
// Not covered here: chips that read their inputs in part (one right on the always-checked runs and on k of the n drawn runs passes
// with chance (k / n)^2, as script/course/Course.sol states; test/CourseRevisionRehearsal.fork.t.sol tries one such counter), replay
// chips built for the register and the counter (the distinct answers rule out every input-ignoring chip for those too), and a
// sequencer that chooses block hashes.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {AttackFixture} from "../attack/AttackFixture.t.sol";
import {LessonBook} from "../../src/LessonBook.sol";
import {Grader} from "../../src/Grader.sol";
import {Netlist} from "../../script/course/Netlist.sol";

contract ReplayChipAuditTest is AttackFixture {
    using Netlist for Netlist.Chip;

    uint256 internal constant SEEDS = 64;

    uint256[5] internal ids;

    function setUp() public {
        _enterFork();
        _fundFloats();
        ids = _reviseLiveCourse();
    }

    /// 2 inputs (never read), 1 output. 4 LATCH and 5 NAND. Output sequence from a zero start:
    /// 0,0,0,0,1,1,1,1,0,0,1,1, which is the hand-made run of lesson 12, now run 0 of the new Memory bit.
    function _replayChip() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        (uint24 q0, uint256 p0) = c.latch();
        (uint24 q1, uint256 p1) = c.latch();
        (uint24 q2, uint256 p2) = c.latch();
        (uint24 q3, uint256 p3) = c.latch();
        uint24 both = c.inv(c.nand(q1, q2));
        uint24 fb = c.nand(both, q3);
        c.drive(p0, fb);
        c.drive(p1, q0);
        c.drive(p2, q1);
        c.drive(p3, q2);
        // the output must be the last signal: copy q3 through two inverters
        c.inv(c.inv(q3));
    }

    function test_F1_TheReplayChipFailsTheNewMemoryBitUnderEveryBlockHash() public {
        uint256 memoryBit = ids[0];
        address learner = makeAddr("cheat learner");
        _passCourse(learner, 11);
        Netlist.Chip memory cheat = _replayChip();

        for (uint256 i = 0; i < SEEDS; ++i) {
            uint256 id = _pay(learner, memoryBit, cheat);
            assertEq(uint8(_status(id)), uint8(Grader.Status.Waiting), "graded only after the next block's hash");
            if (i == 0) _assertGivesTheHandMadeRun(id, memoryBit);
            _reachSeed(id, keccak256(abi.encode("replay chip block hash", i)));
            assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Failed), "the replay chip passed the new Memory bit");
            assertEq(grader.chip(id).testsDone, 2, "passed the hand-made run, failed the first drawn one");
        }
        console.log("replay chips taped out and failed, one block hash each:", SEEDS);
        assertEq(grader.passOf(learner, memoryBit), 0, "no pass recorded");
        assertEq(credential.tokenOf(learner, memoryBit), 0, "no credential");

        // Without a pass, the new register stays shut to this learner.
        LessonBook.Lesson memory register = book.lesson(ids[1]);
        bytes memory reason = _payRefused(learner, ids[1], _allZeros(register.nIn, register.nOut));
        assertEq(reason, abi.encodeWithSelector(Grader.MissingRequiredLesson.selector, memoryBit), "register opened");
    }

    /// Every chip that ignores its inputs gives one fixed answer from its zero start. Each new
    /// stateful lesson checks run 0 always and two drawn runs picked by block hash, and no two of its
    /// 32 stored runs expect the same answer, so such a chip matches at most one run and never passes.
    function test_F1_NoTwoStoredRunsOfTheNewStatefulLessonsExpectTheSameAnswer() public view {
        for (uint256 i = 0; i < 3; ++i) {
            LessonBook.Lesson memory l = book.lesson(ids[i]);
            assertTrue(l.stateful, "stateful");
            assertEq(l.runs, 32, "32 stored runs");
            assertGe(l.fixedTests, 1, "run 0 always");
            assertEq(l.tests, l.fixedTests + 2, "two more runs picked by block hash");

            bytes32[] memory answers = _answers(l, book.rowsOf(ids[i]));
            for (uint256 a = 0; a < answers.length; ++a) {
                for (uint256 b = a + 1; b < answers.length; ++b) {
                    assertTrue(answers[a] != answers[b], string.concat(book.nameOf(ids[i]), ": two runs expect one answer"));
                }
            }
            console.log(book.nameOf(ids[i]), "lesson", ids[i]);
            console.log("  stored runs, every one expecting a different answer:", answers.length);
        }
    }

    /// Steps the chip through run 0 of the lesson on the processor: it gives every stored answer.
    function _assertGivesTheHandMadeRun(uint256 chip, uint256 lessonId) internal view {
        bytes memory table = book.rowsOf(lessonId);
        uint256 beats = book.lesson(lessonId).beats;
        bytes memory state = "";
        bytes memory out;
        for (uint256 beat = 0; beat < beats; ++beat) {
            (state, out) = circuits.step(chip, state, abi.encodePacked(table[2 * beat]));
            assertEq(uint8(out[0]) & 1, uint8(table[2 * beat + 1]), "the replay chip misses the hand-made run");
        }
    }

    /// Each run's expected outputs over exactly the lesson's output pins, hashed.
    function _answers(LessonBook.Lesson memory l, bytes memory table) internal pure returns (bytes32[] memory answers) {
        uint256 inBytes = (uint256(l.nIn) + 7) / 8;
        uint256 outBytes = (uint256(l.nOut) + 7) / 8;
        uint256 rowBytes = inBytes + outBytes;
        uint256 rest = l.nOut % 8;
        answers = new bytes32[](l.runs);
        for (uint256 run = 0; run < l.runs; ++run) {
            bytes memory outs = new bytes(outBytes * l.beats);
            for (uint256 beat = 0; beat < l.beats; ++beat) {
                uint256 offset = (run * l.beats + beat) * rowBytes + inBytes;
                for (uint256 j = 0; j < outBytes; ++j) {
                    bytes1 v = table[offset + j];
                    if (j == outBytes - 1 && rest != 0) v &= bytes1(uint8((uint256(1) << rest) - 1));
                    outs[beat * outBytes + j] = v;
                }
            }
            answers[run] = keccak256(outs);
        }
    }
}
