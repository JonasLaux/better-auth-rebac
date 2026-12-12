import { record } from "./policy.js";

const field = { type: "string", required: true } as const;
export const schema = {
  authRelation: {
    fields: {
      tenantId: field, resource: field, objectId: field, role: field,
      subjectType: field, subjectId: field, subjectRole: field,
    },
    indexes: [
      { fields: ["tenantId", "resource", "objectId", "role", "subjectType", "subjectId", "subjectRole"], unique: true },
      { fields: ["tenantId", "subjectType", "subjectId"] },
    ],
  },
} as const;

export function id(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200 &&
    !value.includes("\0") && value.isWellFormed();
}

export function shape(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
}

// Better Auth accepts Standard Schema v1 for endpoint bodies.
export function server<T>(valid: (body: unknown) => boolean) {
  return {
    method: "POST",
    metadata: { scope: "server" },
    body: {
      "~standard": {
        version: 1,
        vendor: "better-auth-rebac",
        types: undefined as { input: T; output: T } | undefined,
        validate(value: unknown) {
          return valid(value) ? { value: value as T } : { issues: [{ message: "Invalid relation input" }] };
        },
      },
    },
  } as const;
}
