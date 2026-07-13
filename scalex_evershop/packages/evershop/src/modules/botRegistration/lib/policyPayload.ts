import { ACTION_CATALOG } from './actionCatalog.js';

const VALID_ACTION_CODES = ACTION_CATALOG.map((action) => action.actionCode);

export interface PolicyPayloadInput {
  name?: unknown;
  description?: unknown;
  max_requests_per_minute?: unknown;
  max_cart_value?: unknown;
  admin_review_cart_value_threshold?: unknown;
  allowed_category_ids?: unknown;
  action_codes?: unknown;
}

function toNullableNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isNaN(num) ? null : num;
}

/**
 * Validates a bot_policy create/update payload. Returns an error message, or
 * null if valid. Shared by createBotPolicy and updateBotPolicy so the two
 * routes can't drift on what counts as a valid policy.
 */
export function validatePolicyPayload(body: PolicyPayloadInput): string | null {
  if (!body.name || typeof body.name !== 'string' || !body.name.trim()) {
    return 'name is required';
  }
  if (
    body.max_requests_per_minute === undefined ||
    body.max_requests_per_minute === null ||
    body.max_requests_per_minute === '' ||
    Number.isNaN(Number(body.max_requests_per_minute)) ||
    Number(body.max_requests_per_minute) <= 0
  ) {
    return 'max_requests_per_minute is required and must be a positive number';
  }
  if (
    body.max_cart_value !== undefined &&
    body.max_cart_value !== null &&
    body.max_cart_value !== '' &&
    Number.isNaN(Number(body.max_cart_value))
  ) {
    return 'max_cart_value must be a number';
  }
  if (
    body.admin_review_cart_value_threshold !== undefined &&
    body.admin_review_cart_value_threshold !== null &&
    body.admin_review_cart_value_threshold !== '' &&
    Number.isNaN(Number(body.admin_review_cart_value_threshold))
  ) {
    return 'admin_review_cart_value_threshold must be a number';
  }
  const maxCartValue = toNullableNumber(body.max_cart_value);
  const autoApprove = toNullableNumber(body.admin_review_cart_value_threshold);
  if (maxCartValue !== null && autoApprove !== null && autoApprove > maxCartValue) {
    return 'admin_review_cart_value_threshold cannot be greater than max_cart_value';
  }
  if (body.allowed_category_ids !== undefined && !Array.isArray(body.allowed_category_ids)) {
    return 'allowed_category_ids must be an array';
  }
  if (!Array.isArray(body.action_codes) || body.action_codes.length === 0) {
    return 'action_codes must be a non-empty array';
  }
  const invalidActionCodes = (body.action_codes as string[]).filter(
    (code) => !VALID_ACTION_CODES.includes(code)
  );
  if (invalidActionCodes.length > 0) {
    return `Invalid action codes: ${invalidActionCodes.join(', ')}`;
  }
  return null;
}

export function extractPolicyFields(body: PolicyPayloadInput) {
  return {
    name: (body.name as string).trim(),
    description: body.description ? String(body.description).trim() : null,
    max_requests_per_minute: Number(body.max_requests_per_minute),
    max_cart_value: toNullableNumber(body.max_cart_value),
    admin_review_cart_value_threshold: toNullableNumber(body.admin_review_cart_value_threshold),
    allowed_category_ids: JSON.stringify(body.allowed_category_ids ?? []),
    action_codes: body.action_codes as string[]
  };
}
