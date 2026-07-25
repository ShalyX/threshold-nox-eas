// SPDX-License-Identifier: MIT
pragma solidity ^0.8.35;

import {
    IEAS,
    AttestationRequest,
    AttestationRequestData
} from "@ethereum-attestation-service/eas-contracts/contracts/IEAS.sol";
import {ISchemaResolver} from "@ethereum-attestation-service/eas-contracts/contracts/resolver/ISchemaResolver.sol";
import {
    Nox,
    ebool,
    euint256,
    externalEuint256
} from "@iexec-nox/nox-protocol-contracts/contracts/sdk/Nox.sol";

/// @title ThresholdEligibility
/// @notice Binds confidential eligibility attributes to an EAS attestation and
///         evaluates narrow public predicates without exposing those attributes.
contract ThresholdEligibility {
    struct Credential {
        euint256 jurisdiction;
        euint256 riskScore;
        euint256 accredited;
        bytes32 easUID;
        bool initialized;
    }

    IEAS public immutable eas;
    bytes32 public immutable schemaUID;
    address public immutable issuer;

    mapping(address subject => Credential credential) private credentials;
    mapping(address verifier => bool approved) public verifiers;

    error InvalidAddress();
    error NotIssuer();
    error CredentialMissing();
    error VerifierNotApproved();

    event VerifierApprovalChanged(address indexed verifier, bool approved);
    event CredentialRegistered(address indexed subject, bytes32 indexed easUID);
    event EligibilityRequested(
        address indexed subject,
        address indexed verifier,
        bytes32 indexed decisionHandle
    );

    modifier onlyIssuer() {
        if (msg.sender != issuer) revert NotIssuer();
        _;
    }

    constructor(IEAS eas_) {
        if (address(eas_) == address(0)) revert InvalidAddress();
        eas = eas_;
        schemaUID = eas.getSchemaRegistry().register(
            "address issuer,bytes32 jurisdictionHandle,bytes32 riskHandle,bytes32 accreditedHandle",
            ISchemaResolver(address(0)),
            true
        );
        issuer = msg.sender;
        verifiers[msg.sender] = true;
        emit VerifierApprovalChanged(msg.sender, true);
    }

    function setVerifier(address verifier, bool approved) external onlyIssuer {
        if (verifier == address(0)) revert InvalidAddress();
        verifiers[verifier] = approved;
        emit VerifierApprovalChanged(verifier, approved);
    }

    function registerCredential(
        address subject,
        externalEuint256 jurisdictionHandle,
        bytes calldata jurisdictionProof,
        externalEuint256 riskHandle,
        bytes calldata riskProof,
        externalEuint256 accreditedHandle,
        bytes calldata accreditedProof
    ) external onlyIssuer returns (bytes32 easUID) {
        if (subject == address(0)) revert InvalidAddress();

        euint256 jurisdiction = Nox.fromExternal(jurisdictionHandle, jurisdictionProof);
        euint256 riskScore = Nox.fromExternal(riskHandle, riskProof);
        euint256 accredited = Nox.fromExternal(accreditedHandle, accreditedProof);

        Nox.allowThis(jurisdiction);
        Nox.allowThis(riskScore);
        Nox.allowThis(accredited);
        Nox.addViewer(jurisdiction, subject);
        Nox.addViewer(riskScore, subject);
        Nox.addViewer(accredited, subject);

        easUID = _attestCredential(subject, jurisdiction, riskScore, accredited);

        credentials[subject] = Credential({
            jurisdiction: jurisdiction,
            riskScore: riskScore,
            accredited: accredited,
            easUID: easUID,
            initialized: true
        });

        emit CredentialRegistered(subject, easUID);
    }

    function evaluate(
        address subject,
        uint256 expectedJurisdiction,
        uint256 minimumRiskScore
    ) external returns (bytes32 decisionHandle) {
        if (!verifiers[msg.sender]) revert VerifierNotApproved();

        Credential storage credential = credentials[subject];
        if (!credential.initialized) revert CredentialMissing();

        ebool jurisdictionMatches = Nox.eq(
            credential.jurisdiction,
            Nox.toEuint256(expectedJurisdiction)
        );

        euint256 jurisdictionGatedRisk = Nox.select(
            jurisdictionMatches,
            credential.riskScore,
            Nox.toEuint256(0)
        );
        ebool riskPasses = Nox.ge(
            jurisdictionGatedRisk,
            Nox.toEuint256(minimumRiskScore)
        );

        euint256 gatedAccreditation = Nox.select(
            riskPasses,
            credential.accredited,
            Nox.toEuint256(0)
        );
        ebool decision = Nox.eq(gatedAccreditation, Nox.toEuint256(1));

        Nox.allowThis(decision);
        Nox.allowPublicDecryption(decision);

        decisionHandle = ebool.unwrap(decision);
        emit EligibilityRequested(subject, msg.sender, decisionHandle);
    }

    function _attestCredential(
        address subject,
        euint256 jurisdiction,
        euint256 riskScore,
        euint256 accredited
    ) private returns (bytes32) {
        bytes memory attestationData = abi.encode(
            issuer,
            euint256.unwrap(jurisdiction),
            euint256.unwrap(riskScore),
            euint256.unwrap(accredited)
        );

        return eas.attest(
            AttestationRequest({
                schema: schemaUID,
                data: AttestationRequestData({
                    recipient: subject,
                    expirationTime: 0,
                    revocable: true,
                    refUID: bytes32(0),
                    data: attestationData,
                    value: 0
                })
            })
        );
    }

    function credentialAttestation(address subject) external view returns (bytes32) {
        Credential storage credential = credentials[subject];
        if (!credential.initialized) revert CredentialMissing();
        return credential.easUID;
    }
}
