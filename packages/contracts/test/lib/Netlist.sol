// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// @title Netlist
/// @notice Builds a TapeOut netlist one record at a time, in the byte format of TAP-02.
/// @dev Signal 0 is constant 0, signal 1 is constant 1, inputs follow from 2, and every record appends the
///      signals it produces. A circuit's outputs are its last nOut signals, so a design must emit its
///      output-producing records last and in output order. NAND and REF may only read earlier signals;
///      a LATCH may be driven by a later one, which is how feedback is built.
library Netlist {
    struct Chip {
        bytes nl;
        uint24 next;
        uint32 nIn;
        uint32 nands;
        uint32 latches;
        uint32 refs;
    }

    uint24 internal constant LOW = 0;
    uint24 internal constant HIGH = 1;

    error NoSuchInput(uint256 index);
    error FutureSignal(uint24 signal);

    function start(uint32 nIn) internal pure returns (Chip memory c) {
        c.nIn = nIn;
        c.next = uint24(2 + nIn);
    }

    function pin(Chip memory c, uint256 i) internal pure returns (uint24) {
        if (i >= c.nIn) revert NoSuchInput(i);
        return uint24(2 + i);
    }

    function nand(Chip memory c, uint24 a, uint24 b) internal pure returns (uint24 out) {
        if (a >= c.next) revert FutureSignal(a);
        if (b >= c.next) revert FutureSignal(b);
        c.nl = abi.encodePacked(c.nl, bytes1(0x00), a, b);
        out = c.next++;
        c.nands++;
    }

    function inv(Chip memory c, uint24 a) internal pure returns (uint24) {
        return nand(c, a, a);
    }

    function and2(Chip memory c, uint24 a, uint24 b) internal pure returns (uint24) {
        return inv(c, nand(c, a, b));
    }

    /// A LATCH whose input is set later with drive, because that input usually depends on the latch's
    /// own output. `pos` is where its record starts.
    function latch(Chip memory c) internal pure returns (uint24 q, uint256 pos) {
        pos = c.nl.length;
        c.nl = abi.encodePacked(c.nl, bytes1(0x01), uint24(0));
        q = c.next++;
        c.latches++;
    }

    function drive(Chip memory c, uint256 pos, uint24 d) internal pure {
        if (d >= c.next) revert FutureSignal(d);
        c.nl[pos + 1] = bytes1(uint8(d >> 16));
        c.nl[pos + 2] = bytes1(uint8(d >> 8));
        c.nl[pos + 3] = bytes1(uint8(d));
    }

    /// One REF record. Returns the first of the nOuts signals it produces; the rest follow in order.
    function ref(Chip memory c, address cpu, uint256 id, uint24[] memory ins, uint8 nOuts)
        internal
        pure
        returns (uint24 first)
    {
        bytes memory rec = abi.encodePacked(bytes1(0x02), cpu, uint64(id), uint8(ins.length), nOuts);
        for (uint256 i = 0; i < ins.length; i++) {
            if (ins[i] >= c.next) revert FutureSignal(ins[i]);
            rec = abi.encodePacked(rec, ins[i]);
        }
        c.nl = abi.encodePacked(c.nl, rec);
        first = c.next;
        c.next += nOuts;
        c.refs++;
    }
}
