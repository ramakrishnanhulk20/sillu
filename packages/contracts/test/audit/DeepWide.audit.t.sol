// Audit probe for G17: the nesting shape Allowance.fork.t.sol says it does not cover. The deepest chain of reused chips
// where every level has wide pins (a chip a learner can reach by wrapping an earlier passed chip once per level),
// with the lesson's whole memory limit at the bottom. Reuses that test's own builders and its cold-beat meter.
// Not covered here: pins wider than 12 in / 9 out (no passed chip can have them), and repricing by a later hardfork.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {AllowanceForkTest} from "../Allowance.fork.t.sol";
import {LessonBook} from "../../src/LessonBook.sol";
import {Course} from "../../script/course/Course.sol";
import {Netlist} from "../../script/course/Netlist.sol";

contract DeepWideAuditTest is AllowanceForkTest {
    using Netlist for Netlist.Chip;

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
        uint256[3] memory lessons = [uint256(13), 14, 16];
        uint32[3] memory ins = [uint32(9), 9, 12];
        uint32[3] memory outs = [uint32(5), 5, 9];
        for (uint256 i = 0; i < lessons.length; ++i) {
            (LessonBook.Lesson memory l,) = Course.lesson(lessons[i]);
            Pins memory wide = Pins(ins[i], uint32(_max(l.nOut, outs[i])));
            Row memory r = _measure(l, _deepWide(l, wide, false), "deep and wide, memory kept out of the chain");
            console.log(Course.name(lessons[i]));
            console.log(r.gas, l.gasPerBeat, r.finished);
            console.log("ratio x100", uint256(l.gasPerBeat) * 100 / r.gas);
        }
    }

    function test_Audit_DeepAndWide() public {
        uint256[5] memory lessons = [uint256(8), 13, 14, 15, 16];
        for (uint256 i = 0; i < lessons.length; ++i) {
            (LessonBook.Lesson memory l,) = Course.lesson(lessons[i]);
            Pins memory wide = Pins(WIDEST_IN, uint32(_max(l.nOut, 9)));
            Row memory r = _measure(l, _deepWide(l, wide, l.stateful), "deep and wide, memory at the bottom (synthetic: no wide-pin passed chip holds memory)");
            console.log(Course.name(lessons[i]));
            console.log(r.gas, l.gasPerBeat, r.finished);
            console.log("ratio x100", uint256(l.gasPerBeat) * 100 / r.gas);
        }
    }
}
