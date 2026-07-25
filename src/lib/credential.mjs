/**
 * Encrypt the credential attributes in parallel. Each handle is bound to the
 * deployed Threshold application contract by the Nox gateway proof.
 */
export async function encryptCredential(handleClient, applicationContract, values) {
  const accredited = values.accredited ? 1n : 0n;
  const [jurisdiction, riskScore, accreditedResult] = await Promise.all([
    handleClient.encryptInput(values.jurisdiction, "uint256", applicationContract),
    handleClient.encryptInput(values.riskScore, "uint256", applicationContract),
    handleClient.encryptInput(accredited, "uint256", applicationContract),
  ]);

  return {
    jurisdiction,
    riskScore,
    accredited: accreditedResult,
  };
}

export function buildRegisterArgs(subject, encrypted) {
  return [
    subject,
    encrypted.jurisdiction.handle,
    encrypted.jurisdiction.handleProof,
    encrypted.riskScore.handle,
    encrypted.riskScore.handleProof,
    encrypted.accredited.handle,
    encrypted.accredited.handleProof,
  ];
}

export function decisionLabel(value) {
  return value === true ? "Eligible" : "Not eligible";
}

export async function waitForPublicDecision(
  decrypt,
  handle,
  { attempts = 15, delayMs = 2_000 } = {},
) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await decrypt(handle);
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1 && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}
