// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// @title NetlistReader
/// @notice Walks a TapeOut netlist (TAP-02) one record at a time. The Fab uses it to count the parts
///         a chip will burn. The Grader uses it to find every chip a design reuses. Both read
///         through this one walker, so they cannot disagree about where a record ends.
/// @dev Record lengths are TapeOut's: NAND 7 bytes, LATCH 4, REF 31 plus 3 per input. A netlist the
///      walker cannot follow exactly to its last byte is refused. It does not check that the signals
///      a record names exist: TapeOut does that at tape-out, and a netlist TapeOut refuses never
///      becomes a chip.
library NetlistReader {
    uint8 internal constant NAND = 0x00;
    uint8 internal constant LATCH = 0x01;
    uint8 internal constant REF = 0x02;

    uint256 private constant NAND_BYTES = 7;
    uint256 private constant LATCH_BYTES = 4;
    /// Kind (1), processor (20), circuit id (8), input count (1), output count (1).
    uint256 private constant REF_HEAD_BYTES = 31;
    uint256 private constant REF_INPUT_BYTES = 3;
    uint256 private constant REF_PROCESSOR_AT = 1;
    uint256 private constant REF_CIRCUIT_AT = 21;
    uint256 private constant REF_INPUT_COUNT_AT = 29;

    /// @notice One REF record: the chip it reuses and where the record sits in the netlist.
    /// @param processor The circuits contract the reused chip lives on.
    /// @param circuitId The reused chip's id, 64 bits wide in the netlist.
    /// @param start Offset of the record's first byte.
    /// @param pinsAt Offset of the record's input count, where the bytes after the chip's identity begin.
    /// @param end Offset one past the record's last byte.
    struct Reuse {
        address processor;
        uint256 circuitId;
        uint256 start;
        uint256 pinsAt;
        uint256 end;
    }

    /// @notice A record starts with a kind byte that is not NAND, LATCH or REF.
    /// @param offset Where the record starts.
    /// @param kind The byte found there.
    error UnknownRecord(uint256 offset, uint8 kind);

    /// @notice A record runs past the end of the netlist.
    /// @param offset Where the record starts.
    error TruncatedRecord(uint256 offset);

    /// @notice Counts the records of each kind in a netlist.
    /// @dev Reverts with UnknownRecord or TruncatedRecord unless the records fill the netlist exactly.
    ///      The NAND and LATCH counts are the parts TapeOut burns at tape-out: parts inside a reused
    ///      chip were burned when that chip was made and are not counted again.
    /// @param nl The netlist bytes.
    /// @return nands NAND records.
    /// @return latches LATCH records.
    /// @return reuses REF records.
    function count(bytes calldata nl) internal pure returns (uint256 nands, uint256 latches, uint256 reuses) {
        uint256 p = 0;
        while (p < nl.length) {
            uint8 kind;
            (kind, p) = _next(nl, p);
            if (kind == NAND) {
                ++nands;
            } else if (kind == LATCH) {
                ++latches;
            } else {
                ++reuses;
            }
        }
    }

    /// @notice Lists every REF record in a netlist, in order.
    /// @dev Same refusals as count. Walks the netlist twice, once to size the list.
    /// @param nl The netlist bytes.
    /// @return list One entry per REF record.
    function reusesIn(bytes calldata nl) internal pure returns (Reuse[] memory list) {
        (,, uint256 n) = count(nl);
        list = new Reuse[](n);
        uint256 p = 0;
        uint256 i = 0;
        while (i < n) {
            (uint8 kind, uint256 end) = _next(nl, p);
            if (kind == REF) {
                list[i++] = Reuse({
                    processor: address(bytes20(nl[p + REF_PROCESSOR_AT:p + REF_CIRCUIT_AT])),
                    circuitId: uint64(bytes8(nl[p + REF_CIRCUIT_AT:p + REF_INPUT_COUNT_AT])),
                    start: p,
                    pinsAt: p + REF_INPUT_COUNT_AT,
                    end: end
                });
            }
            p = end;
        }
    }

    /// The one place that knows how long a record is.
    function _next(bytes calldata nl, uint256 p) private pure returns (uint8 kind, uint256 end) {
        kind = uint8(nl[p]);
        if (kind == NAND) {
            end = p + NAND_BYTES;
        } else if (kind == LATCH) {
            end = p + LATCH_BYTES;
        } else if (kind == REF) {
            if (p + REF_HEAD_BYTES > nl.length) revert TruncatedRecord(p);
            end = p + REF_HEAD_BYTES + REF_INPUT_BYTES * uint256(uint8(nl[p + REF_INPUT_COUNT_AT]));
        } else {
            revert UnknownRecord(p, kind);
        }
        if (end > nl.length) revert TruncatedRecord(p);
    }
}
