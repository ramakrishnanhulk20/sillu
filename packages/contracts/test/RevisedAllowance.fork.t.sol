// Not covered here: what test/Allowance.fork.t.sol does not cover, since this file uses its shapes and its cold-beat meter: the Grader's own work around each beat, deep nesting through chips with wider pins than the lesson's, a future X Layer gas repricing, and whether the chips compute anything useful. The inherited test also reruns the 16 live lessons here.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {AllowanceForkTest} from "./Allowance.fork.t.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Course} from "../script/course/Course.sol";

/// Invariant G17 for the five lessons the course revision adds: each gives a chip at least one and a
/// half times the gas that the dearest chip within its limits uses for one beat run cold. The new
/// memory bit, register and counter keep their live pins and limits, so the shapes are the live
/// lessons' shapes, and their allowance no longer carries the inline share; the ALU and Sillu-4 are
/// the live lessons unchanged.
contract RevisedAllowanceForkTest is AllowanceForkTest {
    function test_RevisedAllowance_IsAtLeastOneAndAHalfTimesTheDearestColdBeat() public {
        Row[][5] memory rows;
        for (uint256 i = 0; i < 5; ++i) {
            rows[i] = this.measureRevised(Course.REVISED_FIRST + i);
        }

        console.log("");
        console.log("ALLOWANCE AFTER THE COURSE REVISION. Every shape at each new lesson's limits, one beat run");
        console.log("cold, against the gas the new lesson gives a chip per beat. The bar is 1.5 for the dearest, marked *.");
        console.log("");
        console.log("  lesson               | shape                        | cold beat gas | allowance | ratio");
        uint256[5] memory dearest;
        for (uint256 i = 0; i < 5; ++i) {
            uint256 k = Course.REVISED_FIRST + i;
            (LessonBook.Lesson memory l,) = Course.revisedLesson(k);
            for (uint256 j = 1; j < rows[i].length; ++j) {
                if (rows[i][j].gas > rows[i][dearest[i]].gas) dearest[i] = j;
            }
            for (uint256 j = 0; j < rows[i].length; ++j) {
                console.log(_line(Course.name(k), rows[i][j], l.gasPerBeat, j == dearest[i]));
            }
        }
        console.log("");
        for (uint256 i = 0; i < 5; ++i) {
            uint256 k = Course.REVISED_FIRST + i;
            (LessonBook.Lesson memory live,) = Course.lesson(k);
            (LessonBook.Lesson memory l,) = Course.revisedLesson(k);
            console.log(string.concat("  ", Course.name(k), ": allowance live ", vm.toString(live.gasPerBeat), ", new ", vm.toString(l.gasPerBeat)));

            assertGe(
                uint256(l.gasPerBeat) * 2,
                rows[i][dearest[i]].gas * 3,
                string.concat(Course.name(k), ": new allowance under 1.5 times the dearest cold beat")
            );
            for (uint256 j = 0; j < rows[i].length; ++j) {
                assertTrue(
                    rows[i][j].finished,
                    string.concat(Course.name(k), ", ", rows[i][j].shape, ": a cold beat does not finish inside the new allowance")
                );
            }
        }
    }

    /// The new lessons keep the live pins and limits; only runs, test counts and the allowance move.
    function test_RevisedLessons_KeepTheLiveLimits() public pure {
        for (uint256 k = Course.REVISED_FIRST; k <= Course.SILLU4; ++k) {
            (LessonBook.Lesson memory live,) = Course.lesson(k);
            (LessonBook.Lesson memory l,) = Course.revisedLesson(k);
            assertEq(abi.encode(l.nIn, l.nOut, l.stateful, l.beats), abi.encode(live.nIn, live.nOut, live.stateful, live.beats), "pins and beats");
            assertEq(
                abi.encode(l.maxParts, l.maxGates, l.maxStateBits, l.maxReuses, l.maxNetlistBytes),
                abi.encode(live.maxParts, live.maxGates, live.maxStateBits, live.maxReuses, live.maxNetlistBytes),
                "limits"
            );
            assertGe(l.gasPerBeat, live.gasPerBeat, "allowance never lower");
        }
    }

    /// Every shape at one new lesson's limits, as measureLesson builds them for a live lesson.
    function measureRevised(uint256 lessonId) external returns (Row[] memory rows) {
        (LessonBook.Lesson memory l,) = Course.revisedLesson(lessonId);
        Row[] memory found = new Row[](12);
        uint256 n = 0;
        Pins memory own = Pins(l.nIn, l.nOut);

        found[n++] = _measure(l, _chain(l, false), "chain of gates");
        if (l.stateful) found[n++] = _measure(l, _chain(l, true), "chain with memory");
        if (l.maxReuses != 0) {
            found[n++] = _measure(l, _deep(l, false), "deepest");
            found[n++] = _measure(l, _wide(l, own, false, false), "widest");
            found[n++] = _measure(l, _wide(l, own, false, true), "widest distinct");
            uint32 widestOut = uint32(_min(WIDEST_OUT, l.maxGates / l.maxReuses));
            Pins memory wide = Pins(WIDEST_IN, widestOut);
            found[n++] = _measure(l, _wide(l, wide, false, false), "widest pins");
            found[n++] = _measure(l, _wide(l, wide, false, true), "widest pins distinct");
            if (l.stateful) {
                found[n++] = _measure(l, _deep(l, true), "deepest with memory");
                found[n++] = _measure(l, _wide(l, own, true, false), "widest with memory");
                found[n++] = _measure(l, _wide(l, own, true, true), "widest distinct with memory");
                found[n++] = _measure(l, _memoryAtTheBottom(l), "memory at the bottom");
            }
        }
        rows = new Row[](n);
        for (uint256 i = 0; i < n; ++i) {
            rows[i] = found[i];
        }
    }
}
