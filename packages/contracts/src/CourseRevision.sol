// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {LessonBook} from "./LessonBook.sol";
import {Fab} from "./Fab.sol";

/// @title CourseRevision
/// @notice Replaces lessons 12 to 16 of the Sillu course with five new lessons, once, in one
///         transaction, and offers control of the LessonBook and the Fab straight back to the
///         operator wallet it was built with.
/// @dev The operator offers both contracts to this one (two signatures). Anyone may then call revise
///      with the five lessons whose name, spec and tests hash to the commitments fixed at deploy.
///      revise takes both contracts, adds the five lessons, each requiring the one before it and the
///      first requiring lesson 11, prices them, retires lessons 12 to 16, sets the Fab's BEM ceiling,
///      offers both contracts back to the operator and reads every change back. The operator then
///      accepts both (two more signatures).
///
///      It can make no other change. revise is its only function that writes, it holds no money, and
///      after a run it owns both contracts only until the operator accepts, with nothing that can use
///      that ownership or offer it to anyone else. Before a run the operator withdraws an offer by
///      making another one.
contract CourseRevision {
    /// @notice One new lesson, as LessonBook.addLesson takes it.
    /// @param name The lesson's name.
    /// @param spec The lesson's pins, limits and test counts.
    /// @param tests The lesson's table of rows.
    struct Replacement {
        string name;
        LessonBook.Lesson spec;
        bytes tests;
    }

    /// @notice The first live lesson replaced. Lessons 12 to 16 are retired and the first new lesson
    ///         requires lesson 11.
    uint256 public constant FIRST_REPLACED = 12;
    /// @notice How many lessons are replaced.
    uint256 public constant REPLACED = 5;

    /// @notice The LessonBook the lessons are added to and retired from.
    LessonBook public immutable book;
    /// @notice The Fab that prices the new lessons and takes the new BEM ceiling.
    Fab public immutable fab;
    /// @notice The wallet that owns both contracts before the run and is offered them back after it.
    address public immutable operator;
    /// @notice The Fab's BEM ceiling per chip after the run.
    uint256 public immutable maxBemPerChip;

    bytes32 private immutable _commitment0;
    bytes32 private immutable _commitment1;
    bytes32 private immutable _commitment2;
    bytes32 private immutable _commitment3;
    bytes32 private immutable _commitment4;
    uint256 private immutable _price0;
    uint256 private immutable _price1;
    uint256 private immutable _price2;
    uint256 private immutable _price3;
    uint256 private immutable _price4;

    /// @notice True once revise has succeeded. It never runs again.
    bool public revised;

    /// @notice Emitted once per replaced lesson, in course order.
    /// @param retiredLessonId The live lesson retired.
    /// @param lessonId The new lesson that takes its place.
    /// @param commitment The commitment the new lesson matched.
    /// @param price Its price in OKB wei.
    event LessonReplaced(uint256 indexed retiredLessonId, uint256 indexed lessonId, bytes32 commitment, uint256 price);

    /// @notice Emitted once, when the run has succeeded.
    /// @param caller Who sent the run.
    /// @param firstLessonId The first new lesson. The other four follow it in course order.
    /// @param maxBemPerChip The Fab's BEM ceiling per chip now.
    /// @param operator The wallet both contracts are offered back to.
    event CourseRevised(address indexed caller, uint256 firstLessonId, uint256 maxBemPerChip, address indexed operator);

    error ZeroAddress();
    error WiringMismatch();
    error OperatorIsNotOwner(address bookOwner, address fabOwner);
    error EmptyCommitment(uint256 index);
    error ZeroPrice(uint256 index);
    error ZeroBemCeiling();
    error AlreadyRevised();
    error NotOffered(address bookPending, address fabPending);
    error CommitmentMismatch(uint256 index);
    error LessonMismatch(uint256 lessonId);
    error CeilingMismatch(uint256 ceiling);
    error ControlNotOffered(address bookPending, address fabPending);

    /// @notice Fixes everything the run will do.
    /// @dev Reverts with ZeroAddress for a zero contract or operator, WiringMismatch when the Fab does
    ///      not read lessons from this LessonBook, OperatorIsNotOwner unless the operator owns both
    ///      now, EmptyCommitment or ZeroPrice for a zero entry, and ZeroBemCeiling for a zero ceiling.
    /// @param book_ The live LessonBook.
    /// @param fab_ The live Fab.
    /// @param operator_ The wallet that owns both and is offered them back.
    /// @param commitments_ For each new lesson in course order, keccak256 of abi.encode(name, spec, tests).
    /// @param prices_ Each new lesson's price in OKB wei, in course order.
    /// @param maxBemPerChip_ The Fab's BEM ceiling per chip after the run.
    constructor(
        LessonBook book_,
        Fab fab_,
        address operator_,
        bytes32[REPLACED] memory commitments_,
        uint256[REPLACED] memory prices_,
        uint256 maxBemPerChip_
    ) {
        if (address(book_) == address(0) || address(fab_) == address(0) || operator_ == address(0)) {
            revert ZeroAddress();
        }
        if (address(fab_.book()) != address(book_)) revert WiringMismatch();
        if (book_.owner() != operator_ || fab_.owner() != operator_) {
            revert OperatorIsNotOwner(book_.owner(), fab_.owner());
        }
        for (uint256 i = 0; i < REPLACED; ++i) {
            if (commitments_[i] == bytes32(0)) revert EmptyCommitment(i);
            if (prices_[i] == 0) revert ZeroPrice(i);
        }
        if (maxBemPerChip_ == 0) revert ZeroBemCeiling();

        book = book_;
        fab = fab_;
        operator = operator_;
        maxBemPerChip = maxBemPerChip_;
        _commitment0 = commitments_[0];
        _commitment1 = commitments_[1];
        _commitment2 = commitments_[2];
        _commitment3 = commitments_[3];
        _commitment4 = commitments_[4];
        _price0 = prices_[0];
        _price1 = prices_[1];
        _price2 = prices_[2];
        _price3 = prices_[3];
        _price4 = prices_[4];
    }

    /// @notice Makes the revision. Anyone may call it, once, after the operator has offered both
    ///         contracts to this one.
    /// @dev Reverts with AlreadyRevised after a run, NotOffered unless both contracts are offered to
    ///      this one, OperatorIsNotOwner unless the operator still owns both, and CommitmentMismatch
    ///      with the lesson's index when its name, spec or tests differ from its commitment by any
    ///      byte. After the changes it reads everything back and reverts with LessonMismatch,
    ///      CeilingMismatch or ControlNotOffered if any of it is not as committed. A revert leaves
    ///      both offers standing and changes nothing. Emits LessonReplaced for each lesson and then
    ///      CourseRevised.
    /// @param replacements The five lessons in course order: memory bit, register, counter, ALU,
    ///        Sillu-4 computer.
    function revise(Replacement[REPLACED] calldata replacements) external {
        if (revised) revert AlreadyRevised();
        if (book.pendingOwner() != address(this) || fab.pendingOwner() != address(this)) {
            revert NotOffered(book.pendingOwner(), fab.pendingOwner());
        }
        if (book.owner() != operator || fab.owner() != operator) revert OperatorIsNotOwner(book.owner(), fab.owner());
        for (uint256 i = 0; i < REPLACED; ++i) {
            Replacement calldata r = replacements[i];
            if (keccak256(abi.encode(r.name, r.spec, r.tests)) != _commitment(i)) revert CommitmentMismatch(i);
        }
        revised = true;

        // Every call below goes to the LessonBook or the Fab, both fixed at deploy, and `revised` is
        // already set, so nothing can come back into this function. Each loop runs exactly five times.
        book.acceptOwnership();
        fab.acceptOwnership();

        uint256[REPLACED] memory ids;
        uint256 previous = FIRST_REPLACED - 1;
        // forge-lint: disable-start(calls-loop)
        for (uint256 i = 0; i < REPLACED; ++i) {
            uint256[] memory required = new uint256[](1);
            required[0] = previous;
            Replacement calldata r = replacements[i];
            ids[i] = book.addLesson(r.name, r.spec, r.tests, required);
            previous = ids[i];
        }
        for (uint256 i = 0; i < REPLACED; ++i) {
            fab.setPrice(ids[i], _price(i));
        }
        for (uint256 i = 0; i < REPLACED; ++i) {
            book.retire(FIRST_REPLACED + i);
        }
        // forge-lint: disable-end(calls-loop)
        fab.setMaxBemPerChip(maxBemPerChip);
        book.transferOwnership(operator);
        fab.transferOwnership(operator);

        _checkResult(ids);
        // The new ids exist only once addLesson has returned, so these cannot be emitted sooner.
        // forge-lint: disable-start(reentrancy-events)
        for (uint256 i = 0; i < REPLACED; ++i) {
            emit LessonReplaced(FIRST_REPLACED + i, ids[i], _commitment(i), _price(i));
        }
        emit CourseRevised(msg.sender, ids[0], maxBemPerChip, operator);
        // forge-lint: disable-end(reentrancy-events)
    }

    /// @notice The five commitments, in course order.
    /// @return list keccak256 of abi.encode(name, spec, tests) for each new lesson.
    function commitments() external view returns (bytes32[REPLACED] memory list) {
        for (uint256 i = 0; i < REPLACED; ++i) {
            list[i] = _commitment(i);
        }
    }

    /// @notice The five prices, in course order.
    /// @return list Each new lesson's price in OKB wei.
    function prices() external view returns (uint256[REPLACED] memory list) {
        for (uint256 i = 0; i < REPLACED; ++i) {
            list[i] = _price(i);
        }
    }

    /// Reads back every change: each new lesson's name, spec and tests against its commitment, its
    /// required lesson and its price; each old lesson retired; the ceiling; and both contracts held
    /// here and offered to the operator alone.
    function _checkResult(uint256[REPLACED] memory ids) private view {
        uint256 previous = FIRST_REPLACED - 1;
        // Five reads of the LessonBook and the Fab, both fixed at deploy.
        // forge-lint: disable-start(calls-loop)
        for (uint256 i = 0; i < REPLACED; ++i) {
            uint256 id = ids[i];
            uint256[] memory required = book.requiredLessons(id);
            if (
                keccak256(abi.encode(book.nameOf(id), book.lesson(id), book.rowsOf(id))) != _commitment(i)
                    || required.length != 1 || required[0] != previous || fab.priceOf(id) != _price(i)
                    || !book.lesson(FIRST_REPLACED + i).retired
            ) revert LessonMismatch(id);
            previous = id;
        }
        // forge-lint: disable-end(calls-loop)
        uint256 ceiling = fab.maxBemPerChip();
        if (ceiling != maxBemPerChip) revert CeilingMismatch(ceiling);
        address bookPending = book.pendingOwner();
        address fabPending = fab.pendingOwner();
        if (
            bookPending != operator || fabPending != operator || book.owner() != address(this)
                || fab.owner() != address(this)
        ) revert ControlNotOffered(bookPending, fabPending);
    }

    function _commitment(uint256 i) private view returns (bytes32) {
        if (i == 0) return _commitment0;
        if (i == 1) return _commitment1;
        if (i == 2) return _commitment2;
        if (i == 3) return _commitment3;
        return _commitment4;
    }

    function _price(uint256 i) private view returns (uint256) {
        if (i == 0) return _price0;
        if (i == 1) return _price1;
        if (i == 2) return _price2;
        if (i == 3) return _price3;
        return _price4;
    }
}
