// Not covered here: wrong chips outside the lists below, wrong chips built as netlists (one is taped out in test/CourseRevisionRehearsal.fork.t.sol), and the two runs a block hash picks, which only add to what the always-checked runs refuse.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {AttackFixture} from "./attack/AttackFixture.t.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Course} from "../script/course/Course.sol";

/// Deliberately wrong memory bits, registers and counters, written as rules, against the runs the
/// LessonBook stores for the revised lessons 12 to 14. Each rule breaks one behaviour the lesson
/// names. Every one answers some always-checked run wrongly, so none can pass whatever a block hash
/// picks. Before the revision is live the course is revised on the fork first; afterwards the same
/// test reads the live lessons.
contract WrongChipsForkTest is AttackFixture {
    uint256 internal constant MEMORY_BITS = 7;
    uint256 internal constant REGISTERS = 14;
    uint256 internal constant COUNTERS = 15;

    uint256[5] internal ids;

    function setUp() public {
        _enterFork();
        ids = _reviseLiveCourse();
    }

    /// The harness itself: the right rule answers every row of all 32 stored runs of each lesson.
    function test_WrongChips_TheRightRuleAnswersEveryStoredRun() public view {
        for (uint256 i = 0; i < 3; ++i) {
            LessonBook.Lesson memory l = book.lesson(ids[i]);
            bytes memory rows = book.rowsOf(ids[i]);
            for (uint256 run = 0; run < l.runs; ++run) {
                assertTrue(_answersRun(i, type(uint256).max, l, rows, run), "the right rule missed a stored run");
            }
        }
    }

    function test_WrongChips_EveryOneFailsAnAlwaysCheckedRun() public view {
        uint256[3] memory kinds = [MEMORY_BITS, REGISTERS, COUNTERS];
        for (uint256 i = 0; i < 3; ++i) {
            LessonBook.Lesson memory l = book.lesson(ids[i]);
            bytes memory rows = book.rowsOf(ids[i]);
            console.log(book.nameOf(ids[i]), "lesson", ids[i]);
            for (uint256 kind = 0; kind < kinds[i]; ++kind) {
                (uint256 alwaysRight, uint256 drawnRight) = _runsRight(i, kind, l, rows);
                assertLt(alwaysRight, l.fixedTests, string.concat(_name(i, kind), ": right on every always-checked run"));
                console.log(
                    string.concat(
                        "  ",
                        _name(i, kind),
                        ": always-checked runs right ",
                        vm.toString(alwaysRight),
                        " of ",
                        vm.toString(l.fixedTests),
                        ", drawn runs right ",
                        vm.toString(drawnRight),
                        " of ",
                        vm.toString(l.runs - l.fixedTests)
                    )
                );
            }
        }
    }

    function _runsRight(uint256 lesson, uint256 kind, LessonBook.Lesson memory l, bytes memory rows)
        internal
        pure
        returns (uint256 alwaysRight, uint256 drawnRight)
    {
        for (uint256 run = 0; run < l.runs; ++run) {
            if (!_answersRun(lesson, kind, l, rows, run)) continue;
            if (run < l.fixedTests) ++alwaysRight;
            else ++drawnRight;
        }
    }

    /// Whether the rule gives the stored answer on every beat of one run, from a zero start. Kind
    /// type(uint256).max is the right rule.
    function _answersRun(uint256 lesson, uint256 kind, LessonBook.Lesson memory l, bytes memory rows, uint256 run)
        internal
        pure
        returns (bool)
    {
        uint256 q = 0;
        uint256 out;
        for (uint256 beat = 0; beat < l.beats; ++beat) {
            uint256 row = 2 * (run * l.beats + beat);
            (out, q) = _step(lesson, kind, q, uint8(rows[row]));
            if (out != uint8(rows[row + 1])) return false;
        }
        return true;
    }

    function _step(uint256 lesson, uint256 kind, uint256 q, uint256 x) internal pure returns (uint256, uint256) {
        if (kind == type(uint256).max) return Course.stateModel(Course.MEMORY_BIT + lesson, q, x);
        if (lesson == 0) return _wrongMemoryBit(kind, q, x);
        if (lesson == 1) return _wrongRegister(kind, q, x);
        return _wrongCounter(kind, q, x);
    }

    /// Inputs: data, then load. The answer is the bit held before the beat.
    function _wrongMemoryBit(uint256 kind, uint256 q, uint256 x) internal pure returns (uint256 out, uint256 next) {
        uint256 data = x & 1;
        bool load = x >> 1 == 1;
        if (kind == 0) return (q, q);
        if (kind == 1) return (q, data);
        if (kind == 2) return (q, load ? q | data : q);
        if (kind == 3) return (q, load ? q & data : q);
        if (kind == 4) {
            next = load ? data : q;
            return (next, next);
        }
        if (kind == 5) return (q, load ? q : data);
        return (q, load ? data : 0);
    }

    /// Inputs: four data bits, then load. Kinds 0 to 11 break one bit three ways; 12 and 13 break all.
    function _wrongRegister(uint256 kind, uint256 q, uint256 x) internal pure returns (uint256 out, uint256 next) {
        bool load = x >> 4 == 1;
        uint256 right = load ? x & 15 : q;
        if (kind == 12) return (right, right);
        if (kind == 13) return (q, load ? x & 15 : 0);
        uint256 i = kind / 3;
        uint256 how = kind % 3;
        uint256 b = _bit(q, i);
        if (how == 1) b = _bit(x, i);
        if (how == 2 && load) b = _bit(q, i) | _bit(x, i);
        return (q, _withBit(right, i, b));
    }

    /// Input: reset. The answer is the value held next. Kinds 0 to 7 break the reset of one bit two ways.
    function _wrongCounter(uint256 kind, uint256 q, uint256 x) internal pure returns (uint256 out, uint256 next) {
        bool reset = x == 1;
        uint256 up = (q + 1) & 15;
        uint256 right = reset ? 0 : up;
        if (kind == 12) return (q, right);
        if (kind < 8) {
            uint256 i = kind / 2;
            next = kind % 2 == 0 ? _withBit(right, i, _bit(up, i)) : (reset ? _withBit(0, i, _bit(q, i)) : up);
        } else if (kind == 8) {
            next = up;
        } else if (kind == 9) {
            next = reset ? 0 : (q == 15 ? 15 : q + 1);
        } else if (kind == 10) {
            next = reset ? 0 : (q + 1) & 7;
        } else if (kind == 11) {
            next = reset ? 1 : up;
        } else if (kind == 13) {
            next = reset && q < 8 ? 0 : up;
        } else {
            next = reset && q < 4 ? 0 : up;
        }
        return (next, next);
    }

    function _name(uint256 lesson, uint256 kind) internal pure returns (string memory) {
        if (lesson == 0) {
            string[7] memory m = [
                "never loads",
                "loads every beat",
                "can be set, never cleared",
                "can be cleared, never set",
                "answers the new value",
                "load is upside down",
                "forgets after one beat"
            ];
            return m[kind];
        }
        if (lesson == 1) {
            if (kind == 12) return "answers the new value";
            if (kind == 13) return "forgets after one beat";
            string[3] memory r = [" never loads", " loads every beat", " can be set, never cleared"];
            return string.concat("bit ", vm.toString(kind / 3), r[kind % 3]);
        }
        if (kind < 8) {
            string memory how = kind % 2 == 0 ? " keeps counting through reset" : " keeps its value through reset";
            return string.concat("bit ", vm.toString(kind / 2), how);
        }
        string[7] memory c = [
            "never resets",
            "stops at fifteen",
            "counts only to seven",
            "resets to one, not zero",
            "answers the value before the beat",
            "reset works only below eight",
            "reset works only below four"
        ];
        return c[kind - 8];
    }

    function _bit(uint256 v, uint256 i) internal pure returns (uint256) {
        return (v >> i) & 1;
    }

    function _withBit(uint256 v, uint256 i, uint256 b) internal pure returns (uint256) {
        return (v & ~(uint256(1) << i)) | (b << i);
    }
}
