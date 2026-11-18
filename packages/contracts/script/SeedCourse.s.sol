// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console} from "forge-std/Script.sol";
import {Course} from "./course/Course.sol";
import {Netlist} from "./course/Netlist.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Grader} from "../src/Grader.sol";
import {Fab} from "../src/Fab.sol";
import {ICircuits} from "../src/interfaces/ITapeOut.sol";
import {CourseOrder} from "../test/CourseOrder.sol";

/// @title SeedCourse
/// @notice Passes the 16 lessons in order with their reference chips, from the deployer's wallet, so
///         every lesson is proven passable by the real Grader before anyone pays for it. The course is
///         read from the LessonBook in order (CourseOrder), so once the course revision has run it
///         seeds the five lessons that replaced 12 to 16 and never the retired ones.
/// @dev Safe to run any number of times. Each run reads where the course stands from the chain and
///      makes one move: take a lesson left on sale off sale, tape out the next reference chip, or
///      grade one. One move per run because a later lesson's netlist names the ids of earlier chips:
///      sent in one batch, a stranger's chip landing between two of our transactions would shift
///      those ids and make the later tape-out revert. It also means a failed transaction never has a
///      dependent one queued behind it. A reference chip that fails stops the seed before anything
///      more is spent on it. While the deployer is the operator, a lesson is on sale at TapeOut's fee
///      only for its own tape-out. Once the operator is another wallet, the deployer pays each
///      lesson's live price like any learner, and a lesson that is not for sale stops the seed with
///      LessonNotForSale. Reads PRIVATE_KEY and deployments/course-<chain id>.json. On X Layer
///      mainnet it runs only with SILLU_MAINNET=true.
contract SeedCourse is Script {
    uint256 internal constant XLAYER_MAINNET = 196;
    /// Gas sent with each tape-out. Forge's own figure, about 1.3 times what the call used in its
    /// simulation, is less than the Grader insists on having in hand before a beat and before it
    /// records a pass, so a correct chip graded inside its tape-out reverts with NotEnoughGas (the OR
    /// gate did on a fork). 30M covers every lesson here: the dearest, the 4-bit register, lets the
    /// Grader ask for up to about 18M on top of the Fab's own work. Only the gas used is paid.
    uint256 internal constant TAPE_OUT_GAS = 30_000_000;
    /// Most gas sent with one grading call. The Grader's gasToFinish counts every beat at its full
    /// allowance: 147M for the Sillu-4 computer, which uses about 35M. The cap keeps the wallet's
    /// up-front check (gas limit times the fee ceiling) inside a bare-minimum budget. A grading that
    /// needs more than the cap pauses, and the next run carries on.
    uint256 internal constant GRADE_GAS = 60_000_000;

    error ReferenceChipFailed(uint256 lessonId, uint256 circuitId);
    /// A chip neither waiting, running, passed nor failed, which in practice means Expired: its seed
    /// block left the history window. Left for a person to decide.
    error ReferenceChipStuck(uint256 lessonId, uint256 circuitId, Grader.Status status);
    /// The deployer is not the operator and the lesson has no price, so it cannot be taped out.
    error LessonNotForSale(uint256 lessonId);

    struct Wiring {
        uint256 key;
        address deployer;
        ICircuits circuits;
        LessonBook book;
        Grader grader;
        Fab fab;
        uint256 firstCircuitId;
        uint256 fee;
        bool operates;
    }

    /// @notice Makes the seed's next move and prints where the course stands.
    /// @dev Reverts with ReferenceChipFailed when a reference chip fails, ReferenceChipStuck when one
    ///      has expired, LessonNotForSale when a lesson the deployer cannot price has no price, and on
    ///      chain 196 unless SILLU_MAINNET=true.
    function run() external {
        Wiring memory w = _load();
        uint256[17] memory lessons = CourseOrder.lessonIds(w.book);
        uint256[17] memory ids;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            uint256 lessonId = lessons[k];
            uint256 passed = w.grader.passOf(w.deployer, lessonId);
            if (passed != 0) {
                ids[k] = passed;
                continue;
            }
            // A run stopped between its tape-out and taking the lesson off sale leaves it on sale.
            if (w.operates && w.fab.priceOf(lessonId) != 0) {
                vm.broadcast(w.key);
                w.fab.setPrice(lessonId, 0);
                console.log(string.concat("SEED: lesson ", vm.toString(lessonId), " was left on sale; taken off"));
            } else {
                _move(w, k, lessonId, ids);
            }
            break;
        }
        console.log(
            string.concat(
                "SEED: ", vm.toString(_passedCount(w, lessons)), " of ", vm.toString(Course.LESSONS), " lessons passed"
            )
        );
    }

    function _passedCount(Wiring memory w, uint256[17] memory lessons) internal view returns (uint256 count) {
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            if (w.grader.passOf(w.deployer, lessons[k]) != 0) ++count;
        }
    }

    function _load() internal view returns (Wiring memory w) {
        if (block.chainid == XLAYER_MAINNET) {
            require(vm.envOr("SILLU_MAINNET", false), "X Layer mainnet needs SILLU_MAINNET=true");
        }
        w.key = vm.envUint("PRIVATE_KEY");
        w.deployer = vm.addr(w.key);
        string memory json = vm.readFile(
            string.concat(vm.projectRoot(), "/deployments/course-", vm.toString(block.chainid), ".json")
        );
        w.circuits = ICircuits(vm.parseJsonAddress(json, ".circuits"));
        w.book = LessonBook(vm.parseJsonAddress(json, ".book"));
        w.grader = Grader(vm.parseJsonAddress(json, ".grader"));
        w.fab = Fab(vm.parseJsonAddress(json, ".fab"));
        w.firstCircuitId = vm.parseJsonUint(json, ".firstCircuitId");
        w.fee = w.circuits.TAPEOUT_FEE();
        w.operates = w.fab.owner() == w.deployer;
    }

    /// Takes course lesson k, live as `lessonId`, one move further: tapes out its reference chip if it
    /// has none, or grades it.
    function _move(Wiring memory w, uint256 k, uint256 lessonId, uint256[17] memory ids) internal {
        uint256 id = _findChip(w, lessonId);
        Grader.Status status;
        if (id == 0) {
            id = _tapeOut(w, k, lessonId, ids);
            status = _status(w, id);
            console.log(string.concat("SEED: lesson ", vm.toString(lessonId), " taped out as chip ", vm.toString(id)));
        } else {
            status = _status(w, id);
            if (status == Grader.Status.Failed) revert ReferenceChipFailed(lessonId, id);
            if (status == Grader.Status.Waiting && block.number <= w.grader.chip(id).seedBlock) {
                console.log(string.concat("SEED: waiting for the seed block of lesson ", vm.toString(lessonId)));
                return;
            }
            if (status != Grader.Status.Waiting && status != Grader.Status.Running) {
                revert ReferenceChipStuck(lessonId, id, status);
            }
            uint256 gas = w.grader.gasToFinish(id);
            if (gas > GRADE_GAS) gas = GRADE_GAS;
            vm.broadcast(w.key);
            status = w.grader.grade{gas: gas}(id);
            console.log(string.concat("SEED: graded lesson ", vm.toString(lessonId), ", chip ", vm.toString(id)));
        }
        if (status == Grader.Status.Failed) revert ReferenceChipFailed(lessonId, id);
        if (status == Grader.Status.Expired || status == Grader.Status.None) {
            revert ReferenceChipStuck(lessonId, id, status);
        }
    }

    /// While the deployer is the operator: at a price equal to TapeOut's fee a stranger's chip would
    /// be paid from the BEM float with no income, so the lesson is on sale only between these three
    /// transactions. Otherwise the deployer pays the lesson's live price, as any learner does.
    function _tapeOut(Wiring memory w, uint256 k, uint256 lessonId, uint256[17] memory ids)
        internal
        returns (uint256 id)
    {
        Netlist.Chip memory chip = Course.referenceChip(k, address(w.circuits), ids);
        uint32 nOut = w.book.lesson(lessonId).nOut;
        if (w.operates) {
            vm.startBroadcast(w.key);
            w.fab.setPrice(lessonId, w.fee);
            id = w.fab.tapeOut{value: w.fee, gas: TAPE_OUT_GAS}(lessonId, chip.nl, chip.nIn, nOut);
            w.fab.setPrice(lessonId, 0);
            vm.stopBroadcast();
        } else {
            uint256 price = w.fab.priceOf(lessonId);
            if (price == 0) revert LessonNotForSale(lessonId);
            vm.broadcast(w.key);
            id = w.fab.tapeOut{value: price, gas: TAPE_OUT_GAS}(lessonId, chip.nl, chip.nIn, nOut);
        }
    }

    /// The deployer's chip for a lesson, or zero. No chip before firstCircuitId can be the Fab's.
    function _findChip(Wiring memory w, uint256 lessonId) internal view returns (uint256) {
        uint256 last = w.circuits.nextId();
        for (uint256 id = w.firstCircuitId; id <= last; ++id) {
            if (w.fab.makerOf(id) == w.deployer && w.fab.lessonOf(id) == lessonId) return id;
        }
        return 0;
    }

    function _status(Wiring memory w, uint256 id) internal view returns (Grader.Status status) {
        (status,,) = w.grader.statusOf(id);
    }
}
