// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {ICircuits} from "./interfaces/ITapeOut.sol";

/// @title EvalProbe
/// @notice Proves a contract can run a TapeOut chip and act on its answer inside one transaction, and
///         measures what that run costs.
/// @dev Has no owner and no state. It calls whatever address it is given, so its result means nothing
///      about who wrote the circuit or whether the processor is registered. It is a measuring tool, not a
///      grader.
contract EvalProbe {
    /// @notice Emitted after a run whose outputs matched what the caller expected.
    /// @param gasUsed Gas spent on the eval call alone, measured with gasleft() on either side of it.
    event Evaluated(address indexed circuits, uint256 indexed circuitId, bytes inputs, bytes outputs, uint256 gasUsed);

    /// @notice The circuit's outputs differed from what the caller expected.
    error OutputMismatch(bytes expected, bytes actual);

    /// @notice Runs one combinational circuit and reverts unless its outputs equal `expected` byte for byte.
    /// @dev Reverts whatever eval reverts with, for example "has latch: use step" or "no circuit", and
    ///      OutputMismatch when the bytes differ. Emits Evaluated on success.
    /// @param circuits_ The processor's circuits contract.
    /// @param circuitId The circuit to run.
    /// @param inputs Input bits, least significant bit first.
    /// @param expected The exact output bytes the caller expects.
    /// @return outputs The output bytes eval returned.
    function evalAndCheck(ICircuits circuits_, uint256 circuitId, bytes calldata inputs, bytes calldata expected)
        external
        returns (bytes memory outputs)
    {
        uint256 gasBefore = gasleft();
        outputs = circuits_.eval(circuitId, inputs);
        uint256 gasUsed = gasBefore - gasleft();

        if (keccak256(outputs) != keccak256(expected)) revert OutputMismatch(expected, outputs);
        emit Evaluated(address(circuits_), circuitId, inputs, outputs, gasUsed);
    }
}
