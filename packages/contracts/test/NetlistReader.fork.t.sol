// Not covered here: whether the signals a record names exist (TapeOut checks that at tape-out and the reader does not), and long netlists on live chips. The cross-check reads chips strangers taped out, so its sample changes as people tape out and it asserts a minimum sample, not exact chips. On 13 Nov 2026 that sample was 90 chips, 32 of them reusing another chip, 264 records, the longest netlist 504 bytes: live chips on X Layer are small, so long netlists are covered only by the fuzz tests here and by the course's own chips.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {SilluFixture} from "./SilluFixture.sol";
import {Netlist} from "../script/course/Netlist.sol";
import {Chips} from "../script/course/Chips.sol";
import {NetlistReader} from "../src/NetlistReader.sol";
import {ICircuits} from "../src/interfaces/ITapeOut.sol";

contract ReaderHarness {
    function count(bytes calldata nl) external pure returns (uint256, uint256, uint256) {
        return NetlistReader.count(nl);
    }

    function reusesIn(bytes calldata nl) external pure returns (NetlistReader.Reuse[] memory) {
        return NetlistReader.reusesIn(nl);
    }
}

/// The Fab and the Grader both trust this reader to find where each record ends. These tests hold
/// it to TapeOut's own count on chips strangers really taped out.
contract NetlistReaderForkTest is SilluFixture {
    ReaderHarness internal reader;
    address internal constant SOME_PROCESSOR = address(0xC0FFEE);

    function setUp() public {
        _fork();
        reader = new ReaderHarness();
    }

    function test_Count_MatchesWhatTheBuilderWrote() public view {
        _assertCounts(Chips.notGate());
        _assertCounts(Chips.fullAdder());
        _assertCounts(Chips.memoryBit());
        _assertCounts(Chips.adder4(SOME_PROCESSOR, 7));
        _assertCounts(Chips.counter4(SOME_PROCESSOR, 9));
        _assertCounts(Chips.cpu4(Chips.CpuParts(SOME_PROCESSOR, 11, 10, 9, 15)));
    }

    function test_Count_EmptyNetlistHasNothing() public view {
        (uint256 nands, uint256 latches, uint256 reuses) = reader.count("");
        assertEq(nands + latches + reuses, 0, "empty netlist");
    }

    function test_ReusesIn_NamesEachReusedChipAndWhereItsRecordSits() public view {
        Netlist.Chip memory c = Chips.cpu4(Chips.CpuParts(SOME_PROCESSOR, 11, 10, 9, 15));
        NetlistReader.Reuse[] memory list = reader.reusesIn(c.nl);
        assertEq(list.length, 4, "the computer reuses four chips");

        uint256[4] memory ids = [uint256(11), 10, 9, 15];
        uint256[4] memory inputs = [uint256(3), 4, 4, 12];
        for (uint256 i = 0; i < 4; ++i) {
            assertEq(list[i].processor, SOME_PROCESSOR, "processor");
            assertEq(list[i].circuitId, ids[i], "circuit id, in netlist order");
            assertEq(uint8(c.nl[list[i].start]), 0x02, "record starts with the REF kind byte");
            assertEq(list[i].pinsAt, list[i].start + 29, "pins follow the chip's identity");
            assertEq(uint8(c.nl[list[i].pinsAt]), inputs[i], "input count");
            assertEq(list[i].end - list[i].start, 31 + 3 * inputs[i], "record length");
            if (i > 0) assertGe(list[i].start, list[i - 1].end, "records do not overlap");
        }
    }

    function test_ReusesIn_ReadsA64BitCircuitId() public view {
        Netlist.Chip memory c = Netlist.start(1);
        uint24[] memory ins = new uint24[](1);
        ins[0] = 2;
        Netlist.ref(c, SOME_PROCESSOR, type(uint64).max, ins, 1);
        NetlistReader.Reuse[] memory list = reader.reusesIn(c.nl);
        assertEq(list[0].circuitId, type(uint64).max, "widest id a record can hold");
    }

    function test_Refuses_AnUnknownRecordKind() public {
        vm.expectRevert(abi.encodeWithSelector(NetlistReader.UnknownRecord.selector, 0, 3));
        reader.count(hex"03000002000002");

        vm.expectRevert(abi.encodeWithSelector(NetlistReader.UnknownRecord.selector, 7, 0xFF));
        reader.count(hex"00000002000002ff");
    }

    function test_Refuses_ANetlistThatStopsInsideARecord() public {
        vm.expectRevert(abi.encodeWithSelector(NetlistReader.TruncatedRecord.selector, 0));
        reader.count(hex"000000020000");

        vm.expectRevert(abi.encodeWithSelector(NetlistReader.TruncatedRecord.selector, 7));
        reader.count(hex"00000002000002010000");

        bytes memory ref = Chips.register4(SOME_PROCESSOR, 12).nl;
        bytes memory head = new bytes(30);
        bytes memory noInputs = new bytes(34);
        for (uint256 i = 0; i < 34; ++i) {
            if (i < 30) head[i] = ref[i];
            noInputs[i] = ref[i];
        }
        vm.expectRevert(abi.encodeWithSelector(NetlistReader.TruncatedRecord.selector, 0));
        reader.count(head);
        vm.expectRevert(abi.encodeWithSelector(NetlistReader.TruncatedRecord.selector, 0));
        reader.reusesIn(noInputs);
    }

    function test_Refuses_OneTrailingByte() public {
        bytes memory nl = abi.encodePacked(Chips.fullAdder().nl, bytes1(0x00));
        vm.expectRevert(abi.encodeWithSelector(NetlistReader.TruncatedRecord.selector, 63));
        reader.count(nl);
    }

    /// Any bytes at all: the reader either accounts for every byte or refuses with one of its two
    /// errors. It never reads past the end and never returns a count that does not add up.
    function testFuzz_AccountsForEveryByteOrRefuses(bytes calldata nl) public view {
        try reader.reusesIn(nl) returns (NetlistReader.Reuse[] memory list) {
            (uint256 nands, uint256 latches, uint256 reuses) = reader.count(nl);
            assertEq(list.length, reuses, "list and count agree");
            uint256 total = 7 * nands + 4 * latches;
            for (uint256 i = 0; i < list.length; ++i) {
                total += list[i].end - list[i].start;
            }
            assertEq(total, nl.length, "records fill the netlist exactly");
        } catch (bytes memory reason) {
            bytes4 selector = bytes4(reason);
            assertTrue(
                selector == NetlistReader.UnknownRecord.selector || selector == NetlistReader.TruncatedRecord.selector,
                "refused with something other than its own errors"
            );
        }
    }

    /// Netlists made only of well-formed records are never refused.
    function testFuzz_ReadsAnyWellFormedNetlist(uint256 seed, uint8 records) public view {
        bytes memory nl;
        uint256 nands;
        uint256 latches;
        uint256 reuses;
        for (uint256 i = 0; i < records; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint256 kind = r % 3;
            if (kind == 0) {
                nl = abi.encodePacked(nl, bytes1(0x00), bytes6(bytes32(r)));
                ++nands;
            } else if (kind == 1) {
                nl = abi.encodePacked(nl, bytes1(0x01), bytes3(bytes32(r)));
                ++latches;
            } else {
                uint8 nIns = uint8(r >> 8) % 20;
                nl = abi.encodePacked(nl, bytes1(0x02), bytes20(bytes32(r)), uint64(r), nIns, uint8(1), new bytes(3 * uint256(nIns)));
                ++reuses;
            }
        }
        (uint256 gotNands, uint256 gotLatches, uint256 gotReuses) = reader.count(nl);
        assertEq(gotNands, nands, "NAND records");
        assertEq(gotLatches, latches, "LATCH records");
        assertEq(gotReuses, reuses, "REF records");
    }

    /// Real chips, taped out by strangers on live processors. For each one the reader's counts must
    /// rebuild the two sizes TapeOut itself stored: gates and memory bits, both counted through
    /// reuse. A reader that lost its place in even one record could not.
    function test_CrossCheck_LiveNetlistsGiveTheSizesTapeOutStored() public view {
        uint256 processors = FACTORY.cpuCount();
        Sample memory s;
        for (uint256 p = 0; p < processors && p < 80 && (s.chips < 80 || s.withReuse < 5); ++p) {
            ICircuits c = ICircuits(FACTORY.cpuAt(p));
            uint256 last = c.nextId();
            // The first chips on a processor and its latest ones, where the larger designs tend to sit.
            for (uint256 id = 1; id <= last && id <= 6; ++id) {
                _crossCheck(c, id, s);
            }
            for (uint256 id = last > 12 ? last - 5 : 7; id <= last; ++id) {
                _crossCheck(c, id, s);
            }
        }
        console.log("live chips read:", s.chips);
        console.log("of which reuse another chip:", s.withReuse);
        console.log("records walked:", s.records);
        console.log("largest netlist, bytes:", s.longest);
        assertGe(s.chips, 60, "sample of live chips too small to mean anything");
        assertGe(s.withReuse, 5, "sample holds too few chips that reuse another");
        assertGe(s.records, 200, "sample holds too few records");
    }

    struct Sample {
        uint256 chips;
        uint256 withReuse;
        uint256 records;
        uint256 longest;
    }

    function _crossCheck(ICircuits c, uint256 id, Sample memory s) internal view {
        bytes memory nl = c.netlist(id);
        (uint256 nands, uint256 latches, uint256 reuses) = reader.count(nl);
        NetlistReader.Reuse[] memory list = reader.reusesIn(nl);
        uint256 gates = nands + latches;
        uint256 stateBits = latches;
        for (uint256 i = 0; i < list.length; ++i) {
            (,, uint32 innerState, uint32 innerGates) = ICircuits(list[i].processor).circuitInfo(list[i].circuitId);
            gates += innerGates;
            stateBits += innerState;
        }
        (,, uint32 liveState, uint32 liveGates) = c.circuitInfo(id);
        assertEq(gates, liveGates, "gates disagree with TapeOut on a live chip");
        assertEq(stateBits, liveState, "memory bits disagree with TapeOut on a live chip");
        ++s.chips;
        s.records += nands + latches + reuses;
        if (reuses > 0) ++s.withReuse;
        if (nl.length > s.longest) s.longest = nl.length;
    }

    function _assertCounts(Netlist.Chip memory c) internal view {
        (uint256 nands, uint256 latches, uint256 reuses) = reader.count(c.nl);
        assertEq(nands, c.nands, "NAND records");
        assertEq(latches, c.latches, "LATCH records");
        assertEq(reuses, c.refs, "REF records");
    }
}
