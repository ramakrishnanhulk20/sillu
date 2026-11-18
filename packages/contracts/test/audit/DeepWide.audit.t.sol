// Audit probe for G17: the nesting shape Allowance.fork.t.sol says it does not cover. The deepest chain of reused chips
// where every level has wide pins (a chip a learner can reach by wrapping an earlier passed chip once per level),
// with the lesson's whole memory limit at the bottom. Reuses that test's own builders and its cold-beat meter, and takes
// each lesson as the live LessonBook holds it, following the course in order, so after the course revision it measures
// the lessons that replaced 12 to 16.
// Not covered here: pins wider than 12 in / 9 out (no passed chip can have them), and repricing by a later hardfork.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {AllowanceForkTest} from "../Allowance.fork.t.sol";
import {LessonBook} from "../../src/LessonBook.sol";
import {Course} from "../../script/course/Course.sol";
import {Netlist} from "../../script/course/Netlist.sol";
import {CourseOrder} from "../CourseOrder.sol";

contract DeepWideAuditTest is AllowanceForkTest {
    using Netlist for Netlist.Chip;

    LessonBook internal constant LIVE_BOOK = LessonBook(0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668);

    /// Course lesson `k` as the live LessonBook holds it now.
    function _live(uint256 k) internal view returns (LessonBook.Lesson memory) {
        return LIVE_BOOK.lesson(CourseOrder.lessonIds(LIVE_BOOK)[k]);
    }

    function _deepWide(LessonBook.Lesson memory l, Pins memory wide, bool memory_) internal returns (Top memory) {
        uint256 topOwn = _min(l.maxParts, l.maxGates / 2);
        (uint256 inner,) = _nest(wide, l.maxGates - topOwn, l.maxReuses, memory_ ? l.maxStateBits : 0);
        Netlist.Chip memory c = Netlist.start(l.nIn);
        _fill(c, topOwn, 0);
        _reuse(c, inner, wide);
        return Top(_tape(c, l.nOut), topOwn, l.maxReuses, c.nl.length);
    }

    function test_Audit_RealisticWide() public {
        // What a learner can really reach: before lesson 13 the widest passed chip is the 4-bit adder, 9 in and 5 out;
        // before 14 the same; before 16 the ALU, 12 in and 5 out, and the computer's own 9 outputs are the lesson's.
        uint256[3] memory lessons = [Course.REGISTER4, Course.COUNTER4, Course.SILLU4];
        uint32[3] memory ins = [uint32(9), 9, 12];
        uint32[3] memory outs = [uint32(5), 5, 9];
        for (uint256 i = 0; i < lessons.length; ++i) {
            LessonBook.Lesson memory l = _live(lessons[i]);
            Pins memory wide = Pins(ins[i], uint32(_max(l.nOut, outs[i])));
            Row memory r = _measure(l, _deepWide(l, wide, false), "deep and wide, memory kept out of the chain");
            console.log(Course.name(lessons[i]));
            console.log(r.gas, l.gasPerBeat, r.finished);
            console.log("ratio x100", uint256(l.gasPerBeat) * 100 / r.gas);
        }
    }

    function test_Audit_DeepAndWide() public {
        uint256[5] memory lessons = [Course.ADDER4, Course.REGISTER4, Course.COUNTER4, Course.ALU, Course.SILLU4];
        for (uint256 i = 0; i < lessons.length; ++i) {
            LessonBook.Lesson memory l = _live(lessons[i]);
            Pins memory wide = Pins(WIDEST_IN, uint32(_max(l.nOut, 9)));
            Row memory r = _measure(l, _deepWide(l, wide, l.stateful), "deep and wide, memory at the bottom (synthetic: no wide-pin passed chip holds memory)");
            console.log(Course.name(lessons[i]));
            console.log(r.gas, l.gasPerBeat, r.finished);
            console.log("ratio x100", uint256(l.gasPerBeat) * 100 / r.gas);
        }
    }
}
