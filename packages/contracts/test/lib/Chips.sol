// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Netlist} from "./Netlist.sol";

/// @title Chips
/// @notice Reference designs for the Sillu course, from one NAND gate to a 4-bit computer.
/// @dev Bit 0 is always the least significant bit. Every design emits its output records last, because a
///      TapeOut circuit's outputs are its last signals. Where a design reuses an earlier chip it takes that
///      chip's processor and id, since a REF record names both.
library Chips {
    using Netlist for Netlist.Chip;

    /// 1 in, 1 out. 1 NAND.
    function notGate() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(1);
        c.inv(c.pin(0));
    }

    /// 2 in, 1 out. 2 NAND.
    function andGate() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        c.and2(c.pin(0), c.pin(1));
    }

    /// 2 in, 1 out. 3 NAND.
    function orGate() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        uint24 na = c.inv(c.pin(0));
        uint24 nb = c.inv(c.pin(1));
        c.nand(na, nb);
    }

    /// 2 in, 1 out. 4 NAND.
    function xorGate() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        uint24 n1 = c.nand(c.pin(0), c.pin(1));
        uint24 n2 = c.nand(c.pin(0), n1);
        uint24 n3 = c.nand(c.pin(1), n1);
        c.nand(n2, n3);
    }

    /// Inputs a0, a1, sel. Output a1 when sel is 1, a0 otherwise. 4 NAND.
    function mux() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(3);
        uint24 ns = c.inv(c.pin(2));
        uint24 x = c.nand(c.pin(0), ns);
        uint24 y = c.nand(c.pin(1), c.pin(2));
        c.nand(x, y);
    }

    /// Inputs a, b. Outputs sum, carry. 5 NAND.
    function halfAdder() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        uint24 n1 = c.nand(c.pin(0), c.pin(1));
        uint24 n2 = c.nand(c.pin(0), n1);
        uint24 n3 = c.nand(c.pin(1), n1);
        c.nand(n2, n3);
        c.inv(n1);
    }

    /// Inputs a, b, carry in. Outputs sum, carry out. 9 NAND.
    function fullAdder() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(3);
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

    /// Inputs a0..a3, b0..b3, carry in. Outputs s0..s3, carry out. Four reuses of the full adder, plus
    /// 6 NAND that only repeat s0..s2 at the end: each full adder emits its carry right after its sum,
    /// so without them the three low sums would not sit among the last five signals.
    function adder4(address cpu, uint256 fullAdderId) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(9);
        uint24 carry = c.pin(8);
        uint24[3] memory sums;
        for (uint256 i = 0; i < 3; i++) {
            uint24 first = c.ref(cpu, fullAdderId, _three(c.pin(i), c.pin(4 + i), carry), 2);
            sums[i] = first;
            carry = first + 1;
        }
        uint24[3] memory flipped;
        for (uint256 i = 0; i < 3; i++) {
            flipped[i] = c.inv(sums[i]);
        }
        for (uint256 i = 0; i < 3; i++) {
            c.inv(flipped[i]);
        }
        c.ref(cpu, fullAdderId, _three(c.pin(3), c.pin(7), carry), 2);
    }

    /// The same adder with every gate written out and nothing reused. 36 NAND.
    function adder4Flat() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(9);
        uint24 carry = c.pin(8);
        uint24[4] memory n5;
        uint24[4] memory n6;
        uint24 lastN1;
        uint24 lastN4;
        for (uint256 i = 0; i < 4; i++) {
            uint24 a = c.pin(i);
            uint24 b = c.pin(4 + i);
            uint24 n1 = c.nand(a, b);
            uint24 x = c.nand(c.nand(a, n1), c.nand(b, n1));
            uint24 n4 = c.nand(x, carry);
            n5[i] = c.nand(x, n4);
            n6[i] = c.nand(carry, n4);
            if (i < 3) {
                carry = c.nand(n1, n4);
            } else {
                lastN1 = n1;
                lastN4 = n4;
            }
        }
        for (uint256 i = 0; i < 4; i++) {
            c.nand(n5[i], n6[i]);
        }
        c.nand(lastN1, lastN4);
    }

    /// Inputs p0..p3. Outputs p + 1, wrapping from 15 to 0. 15 NAND.
    function incrementer4() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(4);
        uint24[3] memory left;
        uint24[3] memory right;
        uint24 carry = c.pin(0);
        for (uint256 i = 1; i < 4; i++) {
            uint24 p = c.pin(i);
            uint24 n1 = c.nand(p, carry);
            left[i - 1] = c.nand(p, n1);
            right[i - 1] = c.nand(carry, n1);
            if (i < 3) carry = c.inv(n1);
        }
        c.inv(c.pin(0));
        for (uint256 i = 0; i < 3; i++) {
            c.nand(left[i], right[i]);
        }
    }

    /// Inputs q0..q3. Output 1 when all four are 0. 10 NAND.
    function isZero4() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(4);
        uint24 lowAny = c.nand(c.inv(c.pin(0)), c.inv(c.pin(1)));
        uint24 highAny = c.nand(c.inv(c.pin(2)), c.inv(c.pin(3)));
        uint24 any = c.nand(c.inv(lowAny), c.inv(highAny));
        c.inv(any);
    }

    /// Inputs o0..o2, a 3-bit opcode. Outputs six one-hot lines for opcodes 1 to 6:
    /// LDI, ADD, NAND, JMP, JZ, JC. Opcodes 0 and 7 light none. 23 NAND.
    function decoder3() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(3);
        uint24 o0 = c.pin(0);
        uint24 n0 = c.inv(o0);
        uint24 n1 = c.inv(c.pin(1));
        uint24 n2 = c.inv(c.pin(2));
        uint24 p00 = c.and2(n2, n1);
        uint24 p01 = c.and2(n2, c.pin(1));
        uint24 p10 = c.and2(c.pin(2), n1);
        uint24 p11 = c.and2(c.pin(2), c.pin(1));
        uint24[6] memory low;
        low[0] = c.nand(p00, o0);
        low[1] = c.nand(p01, n0);
        low[2] = c.nand(p01, o0);
        low[3] = c.nand(p10, n0);
        low[4] = c.nand(p10, o0);
        low[5] = c.nand(p11, n0);
        for (uint256 i = 0; i < 6; i++) {
            c.inv(low[i]);
        }
    }

    /// Inputs d, load. One LATCH that takes d when load is 1 and keeps its bit otherwise. Output: the
    /// stored bit as it stands this beat. 6 NAND, 1 LATCH.
    function memoryBit() internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(2);
        (uint24 q, uint256 pos) = c.latch();
        uint24 keep = c.nand(q, c.inv(c.pin(1)));
        uint24 take = c.nand(c.pin(0), c.pin(1));
        c.drive(pos, c.nand(keep, take));
        c.inv(c.inv(q));
    }

    /// Inputs d0..d3, load. Outputs the four stored bits. Four reuses of the memory bit.
    function register4(address cpu, uint256 memoryBitId) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(5);
        for (uint256 i = 0; i < 4; i++) {
            uint24[] memory ins = new uint24[](2);
            ins[0] = c.pin(i);
            ins[1] = c.pin(4);
            c.ref(cpu, memoryBitId, ins, 1);
        }
    }

    /// Input reset. Four LATCHes that count up by one each beat, or go to 0 on reset. Outputs the value
    /// the counter will hold next. Reuses the incrementer. 9 NAND, 4 LATCH.
    function counter4(address cpu, uint256 incrementerId) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(1);
        uint24[] memory q = new uint24[](4);
        uint256[4] memory pos;
        for (uint256 i = 0; i < 4; i++) {
            (q[i], pos[i]) = c.latch();
        }
        uint24 plusOne = c.ref(cpu, incrementerId, q, 4);
        uint24 run = c.inv(c.pin(0));
        uint24[4] memory low;
        for (uint256 i = 0; i < 4; i++) {
            low[i] = c.nand(plusOne + uint24(i), run);
        }
        for (uint256 i = 0; i < 4; i++) {
            c.drive(pos[i], c.inv(low[i]));
        }
    }

    /// Inputs a0..a3, b0..b3, then four control lines: ldi, add, nnd, and the carry flag as it stands.
    /// Outputs r0..r3 and the next carry flag. r is b on ldi, a + b on add, NAND(a, b) on nnd, and a when
    /// no line is set. The carry flag changes only on add. Reuses the 4-bit adder. 50 NAND.
    function alu4(address cpu, uint256 adder4Id) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(12);
        uint24[] memory ins = new uint24[](9);
        for (uint256 i = 0; i < 8; i++) {
            ins[i] = c.pin(i);
        }
        ins[8] = Netlist.LOW;
        uint24 sum = c.ref(cpu, adder4Id, ins, 5);

        uint24 notAdd = c.inv(c.pin(9));
        uint24 hold = c.and2(c.and2(c.inv(c.pin(8)), notAdd), c.inv(c.pin(10)));

        uint24[4] memory left;
        uint24[4] memory right;
        for (uint256 i = 0; i < 4; i++) {
            (left[i], right[i]) = _aluBit(c, i, sum + uint24(i), hold);
        }
        uint24 keepFlag = c.nand(c.pin(11), notAdd);
        uint24 takeFlag = c.nand(sum + 4, c.pin(9));

        for (uint256 i = 0; i < 4; i++) {
            c.nand(left[i], right[i]);
        }
        c.nand(keepFlag, takeFlag);
    }

    /// One bit of the ALU's result, as two halves whose NAND is the bit: (ldi and b) or (add and sum)
    /// on the left, (nnd and NAND(a, b)) or (hold and a) on the right.
    function _aluBit(Netlist.Chip memory c, uint256 i, uint24 sumBit, uint24 hold)
        private
        pure
        returns (uint24 left, uint24 right)
    {
        uint24 a = c.pin(i);
        uint24 b = c.pin(4 + i);
        uint24 w = c.nand(c.pin(8), b);
        uint24 x = c.nand(c.pin(9), sumBit);
        uint24 y = c.nand(c.pin(10), c.nand(a, b));
        uint24 z = c.nand(hold, a);
        left = c.and2(w, x);
        right = c.and2(y, z);
    }

    struct CpuParts {
        address cpu;
        uint256 decoderId;
        uint256 isZeroId;
        uint256 incrementerId;
        uint256 aluId;
    }

    /// Sillu-4, a 4-bit computer. Inputs: one instruction, a 3-bit opcode o0..o2 then a 4-bit operand
    /// n0..n3. State: a 4-bit accumulator, a 4-bit program counter and a carry flag, nine LATCHes.
    /// Outputs, as they will stand after this beat: the program counter (4), the accumulator (4), the
    /// carry flag (1). Whoever runs it feeds the instruction the program counter points at, the way a
    /// processor reads a ROM.
    ///
    /// Opcodes: 0 NOP, 1 LDI n (load n), 2 ADD n, 3 NAND n, 4 JMP n, 5 JZ n (jump if the accumulator is
    /// zero), 6 JC n (jump if the carry flag is set), 7 NOP. A program halts by jumping to itself.
    /// 19 NAND and 9 LATCH of its own, around four reused chips.
    function cpu4(CpuParts memory parts) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(7);
        uint24[] memory acc = new uint24[](4);
        uint24[] memory pc = new uint24[](4);
        uint256[9] memory pos;
        for (uint256 i = 0; i < 4; i++) {
            (acc[i], pos[i]) = c.latch();
        }
        for (uint256 i = 0; i < 4; i++) {
            (pc[i], pos[4 + i]) = c.latch();
        }
        uint24 flag;
        (flag, pos[8]) = c.latch();

        uint24 lines = c.ref(parts.cpu, parts.decoderId, _three(c.pin(0), c.pin(1), c.pin(2)), 6);
        uint24 zero = c.ref(parts.cpu, parts.isZeroId, acc, 1);
        uint24 plusOne = c.ref(parts.cpu, parts.incrementerId, pc, 4);
        uint24[4] memory nextPc = _nextPc(c, plusOne, _jump(c, lines, zero, flag));
        for (uint256 i = 0; i < 4; i++) {
            c.drive(pos[4 + i], nextPc[i]);
        }

        uint24[] memory ins = new uint24[](12);
        for (uint256 i = 0; i < 4; i++) {
            ins[i] = acc[i];
            ins[4 + i] = c.pin(3 + i);
        }
        ins[8] = lines;
        ins[9] = lines + 1;
        ins[10] = lines + 2;
        ins[11] = flag;
        uint24 result = c.ref(parts.cpu, parts.aluId, ins, 5);
        for (uint256 i = 0; i < 4; i++) {
            c.drive(pos[i], result + uint24(i));
        }
        c.drive(pos[8], result + 4);
    }

    /// The next program counter: the operand on a jump, the counter plus one otherwise.
    function _nextPc(Netlist.Chip memory c, uint24 plusOne, uint24 jump) private pure returns (uint24[4] memory next) {
        uint24 stay = c.inv(jump);
        uint24[4] memory left;
        uint24[4] memory right;
        for (uint256 i = 0; i < 4; i++) {
            left[i] = c.nand(plusOne + uint24(i), stay);
            right[i] = c.nand(c.pin(3 + i), jump);
        }
        for (uint256 i = 0; i < 4; i++) {
            next[i] = c.nand(left[i], right[i]);
        }
    }

    /// jump = JMP, or JZ with a zero accumulator, or JC with the carry flag set.
    function _jump(Netlist.Chip memory c, uint24 lines, uint24 zero, uint24 flag) private pure returns (uint24) {
        uint24 onZero = c.nand(lines + 4, zero);
        uint24 onCarry = c.nand(lines + 5, flag);
        uint24 both = c.and2(c.inv(lines + 3), onZero);
        return c.nand(both, onCarry);
    }

    function _three(uint24 a, uint24 b, uint24 d) private pure returns (uint24[] memory ins) {
        ins = new uint24[](3);
        ins[0] = a;
        ins[1] = b;
        ins[2] = d;
    }
}
