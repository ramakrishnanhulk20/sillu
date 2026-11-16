// Attacks on the one place two programs read the same bytes (A5, G10, S4, general standard 2): a netlist is read by TapeOut's processor and by Sillu's NetlistReader, and a reader that loses its place could miss a reused chip that TapeOut still runs. Two differential tests: random bytes through the reader and through TapeOut's own byte walk, copied below from its verified source; and random netlists, many of them damaged on purpose, taped out on the live Sillu processor in a fork, where every chip TapeOut agrees to make must be one the reader counted exactly. Not covered here: netlists longer than about 600 bytes, and what a chip computes, which is the Grader's business.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {AttackFixture} from "./AttackFixture.t.sol";
import {NetlistReader} from "../../src/NetlistReader.sol";
import {ICircuits} from "../../src/interfaces/ITapeOut.sol";

/// NetlistReader as the Fab and the Grader call it.
contract ReaderProbe {
    function count(bytes calldata nl) external pure returns (uint256 nands, uint256 latches, uint256 reuses) {
        return NetlistReader.count(nl);
    }

    function reusesIn(bytes calldata nl) external pure returns (NetlistReader.Reuse[] memory) {
        return NetlistReader.reusesIn(nl);
    }
}

/// The byte walk of NetlistVM.analyze, from TapeOut's verified Circuits implementation
/// 0x977f217887E085D298Cb3819cDAD5A0ee35F29B2 (MIT): the same reads in the same order, each one
/// bounds-checked as there, without the checks on what the signals mean.
contract TapeOutWalk {
    function walk(bytes memory nl)
        external
        pure
        returns (uint256 nNand, uint256 nLatch, address[] memory cpus, uint256[] memory ids, uint256 produced)
    {
        cpus = new address[](nl.length / 31 + 1);
        ids = new uint256[](nl.length / 31 + 1);
        uint256 n = 0;
        uint256 p = 0;
        while (p < nl.length) {
            uint8 op = uint8(nl[p]);
            p += 1;
            if (op == 0x00) {
                produced += (_u24(nl, p) | _u24(nl, p + 3)) >> 24;
                p += 6;
                nNand += 1;
                produced += 1;
            } else if (op == 0x01) {
                produced += _u24(nl, p) >> 24;
                p += 3;
                nLatch += 1;
                produced += 1;
            } else if (op == 0x02) {
                cpus[n] = _addr(nl, p);
                ids[n] = _u64(nl, p + 20);
                uint8 rIn = uint8(nl[p + 28]);
                produced += uint8(nl[p + 29]);
                p += 30;
                for (uint256 k = 0; k < rIn; k++) {
                    produced += _u24(nl, p) >> 24;
                    p += 3;
                }
                n += 1;
            } else {
                revert("bad opcode");
            }
        }
        assembly ("memory-safe") {
            mstore(cpus, n)
            mstore(ids, n)
        }
    }

    function _u24(bytes memory b, uint256 p) private pure returns (uint256) {
        return (uint256(uint8(b[p])) << 16) | (uint256(uint8(b[p + 1])) << 8) | uint256(uint8(b[p + 2]));
    }

    function _u64(bytes memory b, uint256 p) private pure returns (uint256 v) {
        for (uint256 i = 0; i < 8; i++) {
            v = (v << 8) | uint8(b[p + i]);
        }
    }

    function _addr(bytes memory b, uint256 p) private pure returns (address a) {
        uint256 v = 0;
        for (uint256 i = 0; i < 20; i++) {
            v = (v << 8) | uint8(b[p + i]);
        }
        a = address(uint160(v));
    }
}

contract ParserAttackTest is AttackFixture {
    ReaderProbe internal reader;
    TapeOutWalk internal tapeOutWalk;
    address internal maker = makeAddr("differential maker");

    function setUp() public {
        _enterFork();
        reader = new ReaderProbe();
        tapeOutWalk = new TapeOutWalk();
        dealERC1155(address(parts), maker, 0, 1_000_000);
        dealERC1155(address(parts), maker, 1, 1_000_000);
        vm.deal(maker, 1000 ether);
    }

    /// Random bytes, weighted so that most start as plausible records: the reader and TapeOut's
    /// walk either both follow the netlist to its last byte, with the same parts and the same
    /// reused chips in the same order, or both refuse it.
    function testFuzz_Reader_AgreesWithTapeOutsWalkOnAnyBytes(bytes memory raw, uint256 salt) public view {
        bytes memory nl = _plausible(raw, salt);
        (bool walked, uint256 nNand, uint256 nLatch, address[] memory cpus, uint256[] memory ids) = _walk(nl);
        (bool read, uint256 nands, uint256 latches, NetlistReader.Reuse[] memory reuses) = _read(nl);

        assertEq(read, walked, "one reader followed a netlist the other refused");
        if (!read) return;
        assertEq(nands, nNand, "NAND parts");
        assertEq(latches, nLatch, "LATCH parts");
        assertEq(reuses.length, cpus.length, "reused chips");
        for (uint256 i = 0; i < reuses.length; ++i) {
            assertEq(reuses[i].processor, cpus[i], "a reused chip's processor");
            assertEq(reuses[i].circuitId, ids[i], "a reused chip's id");
        }
    }

    /// Random netlists on the live processor. Each is built to be valid, reusing the 19 chips that
    /// exist on the Sillu processor, and then, two times in three, damaged: a byte changed, the
    /// end cut off, or bytes added. Whenever TapeOut makes a chip from it, the reader must have
    /// followed it to the end, counted exactly the parts TapeOut burned, and found reused chips
    /// whose sizes add up to the size TapeOut stored. A reuse the reader missed would show here.
    function testFuzz_Reader_CountsExactlyWhatTheLiveProcessorMakes(uint256 seed) public {
        (bytes memory nl, uint32 nIn, uint32 nOut) = _randomNetlist(seed);
        uint256 nandsHeld = parts.balanceOf(maker, 0);
        uint256 latchesHeld = parts.balanceOf(maker, 1);
        vm.prank(maker);
        (bool made, bytes memory answer) =
            address(circuits).call{value: tapeoutFee}(abi.encodeCall(ICircuits.tapeout, (nl, nIn, nOut)));
        if (!made) return;

        uint256 id = abi.decode(answer, (uint256));
        (bool read, uint256 nands, uint256 latches, NetlistReader.Reuse[] memory reuses) = _read(nl);
        assertTrue(read, "TapeOut made a chip from a netlist the reader refuses");
        assertEq(nandsHeld - parts.balanceOf(maker, 0), nands, "NAND parts burned are not the reader's count");
        assertEq(latchesHeld - parts.balanceOf(maker, 1), latches, "LATCH parts burned are not the reader's count");
        _sizesAddUp(id, nands, latches, reuses);
        assertEq(keccak256(circuits.netlist(id)), keccak256(nl), "the stored netlist is not the bytes read");
    }

    /// TapeOut's stored size of a chip must be its own parts plus the sizes of the chips the
    /// reader found reused in it, all of them on the Sillu processor.
    function _sizesAddUp(uint256 id, uint256 nands, uint256 latches, NetlistReader.Reuse[] memory reuses) internal view {
        (,, uint32 stateBits, uint32 gates) = circuits.circuitInfo(id);
        uint256 gateSum = nands + latches;
        uint256 stateSum = latches;
        for (uint256 i = 0; i < reuses.length; ++i) {
            assertEq(reuses[i].processor, address(circuits), "TapeOut ran a reuse the reader places elsewhere");
            (,, uint32 innerState, uint32 innerGates) = circuits.circuitInfo(reuses[i].circuitId);
            gateSum += innerGates;
            stateSum += innerState;
        }
        assertEq(gates, gateSum, "TapeOut counts gates the reader's reuses do not explain");
        assertEq(stateBits, stateSum, "TapeOut counts memory the reader's reuses do not explain");
    }

    /// The 19 chips already on the Sillu processor, read back from chain: the same sums hold.
    function test_Reader_ExplainsEveryChipOnTheLiveProcessor() public view {
        uint256 last = circuits.nextId();
        for (uint256 id = 1; id <= last; ++id) {
            (bool read, uint256 nands, uint256 latches, NetlistReader.Reuse[] memory reuses) = _read(circuits.netlist(id));
            assertTrue(read, "the reader refuses a live chip");
            _sizesAddUp(id, nands, latches, reuses);
        }
    }

    /// The two fuzz tests above prove nothing if nearly every sample is refused at its first byte.
    /// Counted over 300 samples each: how many random byte strings both readers follow to the end,
    /// and how many random netlists, damaged ones among them, the live processor makes into chips.
    function test_Reader_TheDifferentialSamplesAreNotVacuous() public {
        uint256 followed;
        uint256 withReuse;
        for (uint256 i = 0; i < 300; ++i) {
            bytes memory raw = new bytes(_pick(i, 7) % 120);
            for (uint256 j = 0; j < raw.length; ++j) {
                raw[j] = bytes1(uint8(_pick(i, 1000 + j)));
            }
            bytes memory nl = _plausible(raw, _pick(i, 8) | 1);
            (bool read,,, NetlistReader.Reuse[] memory reuses) = _read(nl);
            (bool walked,,,,) = _walk(nl);
            assertEq(read, walked, "one reader followed a netlist the other refused");
            if (read) ++followed;
            if (read && reuses.length != 0) ++withReuse;
        }
        console.log("random byte strings of 300 both readers followed to the end:", followed);
        console.log("  of which hold a reuse record:", withReuse);
        assertGt(followed, 30, "too few random samples are followed to the end");
        assertGt(withReuse, 5, "too few random samples hold a reuse record");

        uint256 made;
        uint256 madeWithReuse;
        for (uint256 seed = 0; seed < 300; ++seed) {
            (bytes memory nl, uint32 nIn, uint32 nOut) = _randomNetlist(seed);
            vm.prank(maker);
            (bool ok,) = address(circuits).call{value: tapeoutFee}(abi.encodeCall(ICircuits.tapeout, (nl, nIn, nOut)));
            if (!ok) continue;
            ++made;
            (,,, NetlistReader.Reuse[] memory reuses) = _read(nl);
            if (reuses.length != 0) ++madeWithReuse;
        }
        console.log("random netlists of 300 the live processor made into chips:", made);
        console.log("  of which reuse a live chip:", madeWithReuse);
        assertGt(made, 60, "too few random netlists become chips");
        assertGt(madeWithReuse, 20, "too few of the chips made reuse another");
    }

    function _read(bytes memory nl)
        internal
        view
        returns (bool ok, uint256 nands, uint256 latches, NetlistReader.Reuse[] memory reuses)
    {
        try reader.count(nl) returns (uint256 a, uint256 b, uint256) {
            (ok, nands, latches) = (true, a, b);
            reuses = reader.reusesIn(nl);
        } catch {
            try reader.reusesIn(nl) {
                revert("reusesIn followed a netlist count refused");
            } catch {}
        }
    }

    function _walk(bytes memory nl)
        internal
        view
        returns (bool ok, uint256 nNand, uint256 nLatch, address[] memory cpus, uint256[] memory ids)
    {
        try tapeOutWalk.walk(nl) returns (uint256 a, uint256 b, address[] memory c, uint256[] memory d, uint256) {
            (ok, nNand, nLatch, cpus, ids) = (true, a, b, c, d);
        } catch {}
    }

    /// Turns fuzzed bytes into something that mostly looks like records, so that the walkers get
    /// past the first byte: every byte that would start a record is pulled into the range 0 to 2
    /// (now and then 3, which is no record), and a reuse record's input count into 0 to 7. Three
    /// times in four the bytes after the last whole record are dropped, so that most samples are
    /// followed to the end and the rest stop inside a record.
    function _plausible(bytes memory raw, uint256 salt) internal pure returns (bytes memory nl) {
        nl = raw.length > 600 ? new bytes(600) : new bytes(raw.length);
        for (uint256 i = 0; i < nl.length; ++i) {
            nl[i] = raw[i];
        }
        if (salt % 5 == 0) return nl;
        uint256 p = 0;
        uint256 whole = 0;
        while (p < nl.length) {
            uint8 kind = uint8(nl[p]) % (salt % 7 == 0 ? 4 : 3);
            nl[p] = bytes1(kind);
            if (kind == 0) {
                p += 7;
            } else if (kind == 1) {
                p += 4;
            } else if (kind == 2) {
                if (p + 29 < nl.length) nl[p + 29] = bytes1(uint8(nl[p + 29]) % 8);
                p += 31 + (p + 29 < nl.length ? 3 * uint256(uint8(nl[p + 29])) : 0);
            } else {
                p += 1;
            }
            if (p <= nl.length) whole = p;
        }
        if (salt % 4 != 0) {
            assembly ("memory-safe") {
                mstore(nl, whole)
            }
        }
    }

    function _randomNetlist(uint256 seed) internal view returns (bytes memory nl, uint32 nIn, uint32 nOut) {
        nIn = uint32(1 + _pick(seed, 0) % 4);
        uint256 signals = 2 + nIn;
        uint256 records = 1 + _pick(seed, 1) % 12;
        for (uint256 r = 0; r < records; ++r) {
            uint256 kind = _pick(seed, 100 + r) % 10;
            if (kind < 6) {
                nl = abi.encodePacked(nl, bytes1(0x00), uint24(_pick(seed, 200 + r) % signals), uint24(_pick(seed, 300 + r) % signals));
                signals += 1;
            } else if (kind < 8) {
                nl = abi.encodePacked(nl, bytes1(0x01), uint24(_pick(seed, 200 + r) % signals));
                signals += 1;
            } else {
                (bytes memory record, uint256 outs) = _randomReuse(seed, r, signals);
                nl = abi.encodePacked(nl, record);
                signals += outs;
            }
        }
        nOut = uint32(1 + _pick(seed, 2) % 3);
        if (nOut > signals - 2 - nIn) nOut = uint32(signals - 2 - nIn);
        nl = _damage(nl, seed);
    }

    /// One reuse record naming a chip that exists on the Sillu processor, with its real pin counts.
    function _randomReuse(uint256 seed, uint256 r, uint256 signals) internal view returns (bytes memory record, uint256 outs) {
        uint256 id = 1 + _pick(seed, 200 + r) % circuits.nextId();
        (uint32 rIn, uint32 rOut,,) = circuits.circuitInfo(id);
        record = abi.encodePacked(bytes1(0x02), address(circuits), uint64(id), uint8(rIn), uint8(rOut));
        for (uint256 k = 0; k < rIn; ++k) {
            record = abi.encodePacked(record, uint24(_pick(seed, 1000 + 20 * r + k) % signals));
        }
        outs = rOut;
    }

    /// Two times in three: one byte changed, the end cut off, or three bytes added.
    function _damage(bytes memory nl, uint256 seed) internal pure returns (bytes memory) {
        uint256 damage = _pick(seed, 3) % 6;
        if (damage == 0 || damage == 1) {
            nl[_pick(seed, 4) % nl.length] = bytes1(uint8(_pick(seed, 5)));
        } else if (damage == 2) {
            bytes memory cut = new bytes(_pick(seed, 4) % nl.length);
            for (uint256 i = 0; i < cut.length; ++i) {
                cut[i] = nl[i];
            }
            return cut;
        } else if (damage == 3) {
            return abi.encodePacked(nl, bytes3(uint24(_pick(seed, 4))));
        }
        return nl;
    }

    function _pick(uint256 seed, uint256 n) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(seed, n)));
    }
}
