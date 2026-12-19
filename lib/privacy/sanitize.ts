import type {
  PageHeading,
  PrivacyResult,
  RawInteractiveElement,
  RawObservation,
  SanitizedInteractiveElement,
  SanitizedObservation,
} from '../../shared/contracts';
import { assessSensitiveFieldMetadata } from './detect-pii.ts';
import { registerCanaryValues, verifyOutgoingPayload } from './privacy-guard.ts';
import { RedactionSession } from './redact.ts';

export const PRIVACY_ENGINE_VERSION = '1.0.0';

function generateObservationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint32Array(2);
    crypto.getRandomValues(bytes);
    const a = (bytes[0] ?? 0).toString(16).padStart(8, '0');
    const b = (bytes[1] ?? 0).toString(16).padStart(8, '0');
    return `obs_${a}${b}`;
  }
  return `obs_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 10)}`;
}

function isValidRawObservation(candidate: unknown): candidate is RawObservation {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return false;
  }
  const obj = candidate as Record<string, unknown>;
  return (
    typeof obj.documentId === 'string' &&
    obj.documentId.trim().length > 0 &&
    typeof obj.title === 'string' &&
    typeof obj.url === 'string' &&
    typeof obj.visibleText === 'string' &&
    Array.isArray(obj.headings) &&
    Array.isArray(obj.elements) &&
    typeof obj.capturedAt === 'string' &&
    typeof obj.truncated === 'boolean' &&
    Array.isArray(obj.truncationReasons)
  );
}

function sanitizeElement(
  el: RawInteractiveElement,
  session: RedactionSession,
  knownSensitiveValues: string[],
): SanitizedInteractiveElement {
  // Assess sensitivity strictly from metadata BEFORE considering `el.value`.
  const assessment = assessSensitiveFieldMetadata(el);

  const labelResult = el.label !== undefined ? session.redactText(el.label) : undefined;
  const accessibleNameResult =
    el.accessibleName !== undefined ? session.redactText(el.accessibleName) : undefined;
  const textResult = el.text !== undefined ? session.redactText(el.text) : undefined;
  const placeholderResult =
    el.placeholder !== undefined ? session.redactText(el.placeholder) : undefined;
  const hrefResult = el.href !== undefined ? session.redactUrl(el.href) : undefined;

  let sanitizedValue: string | undefined;
  let valueRedacted = false;

  if (assessment.isPasswordField || assessment.excludeValue) {
    // Password and sensitive fields are NEVER read or processed.
    // Even if a caller unexpectedly supplied `el.value`, omit it without reading/logging it.
    sanitizedValue = undefined;
    valueRedacted = true;
    session.recordSensitiveField(1);
    if (
      !assessment.isPasswordField &&
      typeof el.value === 'string' &&
      el.value.trim().length >= 4
    ) {
      knownSensitiveValues.push(el.value);
    }
  } else if (el.value !== undefined) {
    const valResult = session.redactText(el.value);
    sanitizedValue = valResult.text;
    valueRedacted = valResult.redacted;
  }

  const redacted =
    valueRedacted ||
    Boolean(labelResult?.redacted) ||
    Boolean(accessibleNameResult?.redacted) ||
    Boolean(textResult?.redacted) ||
    Boolean(placeholderResult?.redacted) ||
    Boolean(hrefResult?.redacted);

  return {
    id: el.id,
    tag: el.tag,
    type: el.type,
    role: el.role,
    label: labelResult?.text,
    accessibleName: accessibleNameResult?.text,
    text: textResult?.text,
    placeholder: placeholderResult?.text,
    autocomplete: el.autocomplete,
    sanitizedValue,
    redacted,
    isSensitiveField: assessment.isSensitive,
    disabled: el.disabled,
    href: hrefResult?.url,
    boundingBox: {
      x: el.boundingBox.x,
      y: el.boundingBox.y,
      width: el.boundingBox.width,
      height: el.boundingBox.height,
    },
  };
}

/**
 * Sanitises a `RawObservation` locally in memory and verifies the resulting
 * `SanitizedObservation` through the privacy guard before returning it.
 *
 * Fail-closed contract:
 * - On any error or failed verification, returns `status: 'blocked'`.
 * - Never falls back to raw data.
 * - Never logs or persists raw values.
 */
export async function sanitizeObservation(
  rawObservation: RawObservation,
): Promise<PrivacyResult> {
  if (!isValidRawObservation(rawObservation)) {
    return {
      status: 'blocked',
      reason: 'Sanitisation could not be verified',
      blockedCategories: ['malformed_observation'],
      detections: [],
    };
  }

  try {
    const session = new RedactionSession();
    const knownSensitiveValues: string[] = [];

    const titleResult = session.redactText(rawObservation.title);
    const urlResult = session.redactUrl(rawObservation.url);
    const textResult = session.redactText(rawObservation.visibleText);

    const headings: PageHeading[] = rawObservation.headings.map((heading) => ({
      level: heading.level,
      text: session.redactText(heading.text).text,
    }));

    const elements: SanitizedInteractiveElement[] = rawObservation.elements.map((el) =>
      sanitizeElement(el, session, knownSensitiveValues),
    );

    const truncationReasons = rawObservation.truncationReasons.map(
      (reason) => session.redactText(reason).text,
    );

    const sanitizedObservation: SanitizedObservation = {
      observationId: generateObservationId(),
      documentId: rawObservation.documentId,
      ...(rawObservation.tabId !== undefined ? { tabId: rawObservation.tabId } : {}),
      title: titleResult.text,
      url: urlResult.url,
      sanitizedText: textResult.text,
      headings,
      elements,
      capturedAt: rawObservation.capturedAt,
      verifiedAt: new Date().toISOString(),
      truncated: rawObservation.truncated,
      truncationReasons,
    };

    const detections = session.getDetections();
    const knownRawValues = [
      ...session.getTrackedRawValuesForVerification(),
      ...knownSensitiveValues,
    ];

    // Store raw canary values locally in memory for this documentId so
    // `sendSanitizedToAgent(task, observation)` automatically verifies them
    // without requiring callers to pass raw values through the browser bridge.
    registerCanaryValues({
      documentId: rawObservation.documentId,
      values: knownRawValues,
    });

    const verification = verifyOutgoingPayload(sanitizedObservation, undefined, {
      knownRawValues,
      skipTaskCheck: true,
    });

    if (!verification.allowed) {
      return {
        status: 'blocked',
        reason: verification.reason ?? 'Sanitisation could not be verified',
        blockedCategories: verification.blockedCategories,
        detections,
      };
    }

    return {
      status: 'sanitized',
      observation: sanitizedObservation,
      detections,
      gatewayVerified: true,
      engineVersion: PRIVACY_ENGINE_VERSION,
    };
  } catch {
    return {
      status: 'blocked',
      reason: 'Sanitisation could not be verified',
      blockedCategories: [],
      detections: [],
    };
  }
}
