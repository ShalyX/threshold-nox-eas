// SPDX-License-Identifier: MIT
pragma solidity ^0.8.35;

import {
    IEAS,
    AttestationRequest,
    AttestationRequestData,
    RevocationRequest,
    RevocationRequestData
} from "@ethereum-attestation-service/eas-contracts/contracts/IEAS.sol";
import {SchemaRecord} from "@ethereum-attestation-service/eas-contracts/contracts/ISchemaRegistry.sol";
import {
    Nox,
    ebool,
    euint256,
    externalEuint256
} from "@iexec-nox/nox-protocol-contracts/contracts/sdk/Nox.sol";

/// @title ThresholdEligibility
/// @notice Binds confidential eligibility attributes to an EAS attestation and
///         evaluates immutable issuer-defined policies without exposing attributes.
contract ThresholdEligibility {
    struct Credential {
        euint256 jurisdiction;
        euint256 riskScore;
        euint256 accredited;
        bytes32 easUID;
        uint256 version;
        bool initialized;
    }

    struct Policy {
        uint256 expectedJurisdiction;
        uint256 minimumRiskScore;
        bool requiresAccreditation;
        bool publicResult;
        bool initialized;
    }

    struct Decision {
        bytes32 handle;
        bool initialized;
    }

    IEAS public immutable eas;
    bytes32 public immutable schemaUID;
    address public immutable issuer;
    uint256 public nextPolicyId = 1;

    mapping(address subject => Credential credential) private credentials;
    mapping(address verifier => bool approved) public verifiers;
    mapping(uint256 policyId => Policy policy) public policies;
    mapping(uint256 policyId => mapping(address verifier => bool approved)) public policyVerifiers;
    mapping(address subject => mapping(uint256 policyId => bool consented)) public publicResultConsent;
    mapping(address subject => mapping(uint256 credentialVersion => mapping(uint256 policyId => Decision decision))) private decisions;

    error InvalidAddress();
    error InvalidSchema();
    error InvalidRiskScore();
    error NotIssuer();
    error CredentialMissing();
    error PolicyMissing();
    error PolicyNotPublic();
    error PolicyVerifierNotApproved();
    error PublicResultConsentMissing();
    error VerifierNotApproved();

    event VerifierApprovalChanged(address indexed verifier, bool approved);
    event PolicyCreated(
        uint256 indexed policyId,
        uint256 expectedJurisdiction,
        uint256 minimumRiskScore,
        bool requiresAccreditation,
        bool publicResult
    );
    event CredentialRegistered(address indexed subject, bytes32 indexed easUID, uint256 version);
    event CredentialRevoked(address indexed subject, bytes32 indexed easUID, uint256 version);
    event PolicyVerifierChanged(uint256 indexed policyId, address indexed verifier, bool approved);
    event PublicResultConsentChanged(address indexed subject, uint256 indexed policyId, bool consented);
    event EligibilityRequested(
        address indexed subject,
        address indexed verifier,
        uint256 indexed policyId,
        uint256 credentialVersion,
        bytes32 decisionHandle,
        bool cached
    );

    modifier onlyIssuer() {
        if (msg.sender != issuer) revert NotIssuer();
        _;
    }

    constructor(IEAS eas_, bytes32 schemaUID_) {
        if (address(eas_) == address(0)) revert InvalidAddress();
        SchemaRecord memory schema = eas_.getSchemaRegistry().getSchema(schemaUID_);
        if (
            schema.uid != schemaUID_ ||
            !schema.revocable ||
            address(schema.resolver) != address(0) ||
            keccak256(bytes(schema.schema)) != keccak256(bytes(
                "address issuer,bytes32 jurisdictionHandle,bytes32 riskHandle,bytes32 accreditedHandle"
            ))
        ) revert InvalidSchema();
        eas = eas_;
        schemaUID = schemaUID_;
        issuer = msg.sender;
        verifiers[msg.sender] = true;
        emit VerifierApprovalChanged(msg.sender, true);
    }

    function setVerifier(address verifier, bool approved) external onlyIssuer {
        if (verifier == address(0)) revert InvalidAddress();
        verifiers[verifier] = approved;
        emit VerifierApprovalChanged(verifier, approved);
    }

    /// @notice Creates an immutable policy. Updating requirements requires a new policy ID.
    function createPolicy(
        uint256 expectedJurisdiction,
        uint256 minimumRiskScore,
        bool requiresAccreditation,
        bool publicResult
    ) external onlyIssuer returns (uint256 policyId) {
        if (minimumRiskScore == 0 || minimumRiskScore > 100) revert InvalidRiskScore();
        policyId = nextPolicyId++;
        policies[policyId] = Policy({
            expectedJurisdiction: expectedJurisdiction,
            minimumRiskScore: minimumRiskScore,
            requiresAccreditation: requiresAccreditation,
            publicResult: publicResult,
            initialized: true
        });
        emit PolicyCreated(
            policyId,
            expectedJurisdiction,
            minimumRiskScore,
            requiresAccreditation,
            publicResult
        );
    }

    /// @notice Global verifier approval is necessary but not sufficient; each policy has its own audience.
    function setPolicyVerifier(
        uint256 policyId,
        address verifier,
        bool approved
    ) external onlyIssuer {
        if (!policies[policyId].initialized) revert PolicyMissing();
        if (verifier == address(0)) revert InvalidAddress();
        if (approved && !verifiers[verifier]) revert VerifierNotApproved();
        policyVerifiers[policyId][verifier] = approved;
        emit PolicyVerifierChanged(policyId, verifier, approved);
    }

    function setPublicResultConsent(uint256 policyId, bool consented) external {
        Policy storage policy = policies[policyId];
        if (!policy.initialized) revert PolicyMissing();
        if (!policy.publicResult) revert PolicyNotPublic();
        publicResultConsent[msg.sender][policyId] = consented;
        emit PublicResultConsentChanged(msg.sender, policyId, consented);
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

        if (credentials[subject].initialized) {
            _revokeCredential(subject);
        }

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
        uint256 version = credentials[subject].version + 1;

        credentials[subject] = Credential({
            jurisdiction: jurisdiction,
            riskScore: riskScore,
            accredited: accredited,
            easUID: easUID,
            version: version,
            initialized: true
        });

        emit CredentialRegistered(subject, easUID, version);
    }

    function revokeCredential(address subject) external onlyIssuer {
        if (!credentials[subject].initialized) revert CredentialMissing();
        _revokeCredential(subject);
    }

    function evaluate(
        address subject,
        uint256 policyId
    ) external returns (bytes32 decisionHandle) {
        if (!verifiers[msg.sender]) revert VerifierNotApproved();

        Credential storage credential = credentials[subject];
        if (!credential.initialized) revert CredentialMissing();
        Policy storage policy = policies[policyId];
        if (!policy.initialized) revert PolicyMissing();
        if (policy.publicResult && !publicResultConsent[subject][policyId]) revert PublicResultConsentMissing();
        if (!policyVerifiers[policyId][msg.sender]) revert PolicyVerifierNotApproved();

        Decision storage cached = decisions[subject][credential.version][policyId];
        if (cached.initialized) {
            decisionHandle = cached.handle;
            if (!policy.publicResult) {
                Nox.addViewer(ebool.wrap(decisionHandle), msg.sender);
            }
            emit EligibilityRequested(
                subject,
                msg.sender,
                policyId,
                credential.version,
                decisionHandle,
                true
            );
            return decisionHandle;
        }

        ebool jurisdictionMatches = Nox.eq(
            credential.jurisdiction,
            Nox.toEuint256(policy.expectedJurisdiction)
        );

        euint256 jurisdictionGatedRisk = Nox.select(
            jurisdictionMatches,
            credential.riskScore,
            Nox.toEuint256(0)
        );
        ebool riskPasses = Nox.ge(
            jurisdictionGatedRisk,
            Nox.toEuint256(policy.minimumRiskScore)
        );

        ebool decision = riskPasses;
        if (policy.requiresAccreditation) {
            euint256 gatedAccreditation = Nox.select(
                riskPasses,
                credential.accredited,
                Nox.toEuint256(0)
            );
            decision = Nox.eq(gatedAccreditation, Nox.toEuint256(1));
        }

        euint256 policyBoundValue = Nox.select(
            decision,
            Nox.toEuint256(policyId),
            Nox.toEuint256(0)
        );
        decision = Nox.eq(policyBoundValue, Nox.toEuint256(policyId));

        Nox.allowThis(decision);
        if (policy.publicResult) {
            Nox.allowPublicDecryption(decision);
        } else {
            Nox.addViewer(decision, msg.sender);
        }

        decisionHandle = ebool.unwrap(decision);
        decisions[subject][credential.version][policyId] = Decision({
            handle: decisionHandle,
            initialized: true
        });
        emit EligibilityRequested(
            subject,
            msg.sender,
            policyId,
            credential.version,
            decisionHandle,
            false
        );
    }

    function _revokeCredential(address subject) private {
        Credential storage credential = credentials[subject];
        bytes32 easUID = credential.easUID;
        uint256 version = credential.version;
        eas.revoke(
            RevocationRequest({
                schema: schemaUID,
                data: RevocationRequestData({uid: easUID, value: 0})
            })
        );
        credential.initialized = false;
        emit CredentialRevoked(subject, easUID, version);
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

    function credentialVersion(address subject) external view returns (uint256) {
        Credential storage credential = credentials[subject];
        if (!credential.initialized) revert CredentialMissing();
        return credential.version;
    }

    function decisionFor(
        address subject,
        uint256 credentialVersion_,
        uint256 policyId
    ) external view returns (bytes32 handle, bool initialized) {
        Decision storage decision = decisions[subject][credentialVersion_][policyId];
        return (decision.handle, decision.initialized);
    }
}
