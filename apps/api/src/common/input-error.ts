import { BadRequestException, type ValidationError } from '@nestjs/common';
import type { ZodIssue, ZodType } from 'zod';

/** 400 with the field it belongs to, so a form can show the message next to it. */
export function inputError(field: string, message: string) {
  return new BadRequestException({ statusCode: 400, message, field });
}

/** Parses request data. The first problem becomes a 400 with `message` and `field`. */
export function parseInput<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  if (!issue) throw new BadRequestException('Check your input.');
  throw inputError(issue.path.join('.'), describeIssue(issue));
}

/** Same format for the class based request types. */
export function classValidationError(errors: ValidationError[]) {
  let current = errors[0];
  const path: string[] = [];
  while (current) {
    path.push(current.property);
    const message = Object.values(current.constraints ?? {})[0];
    if (message) return inputError(path.join('.'), message);
    current = current.children?.[0];
  }
  return new BadRequestException('Check your input.');
}

function describeIssue(issue: ZodIssue): string {
  const name = fieldName(issue.path);
  // Messages written for a field win over the generic ones.
  if (!/^(Too big|Too small|Invalid|Unrecognized)/.test(issue.message)) return issue.message;
  switch (issue.code) {
    case 'too_big':
      return issue.origin === 'string'
        ? `${name} can have at most ${issue.maximum} characters.`
        : issue.origin === 'array'
          ? `${name} can have at most ${issue.maximum} entries.`
          : `${name} can be at most ${issue.maximum}.`;
    case 'too_small':
      return issue.origin === 'string'
        ? `${name} needs at least ${issue.minimum} characters.`
        : `${name} must be at least ${issue.minimum}.`;
    case 'invalid_type':
      return issue.message.endsWith('received undefined')
        ? `${name} is missing.`
        : `${name} is not valid.`;
    default:
      return `${name} is not valid.`;
  }
}

function fieldName(path: PropertyKey[]): string {
  const key = path.filter((part) => typeof part === 'string').at(-1) ?? 'Input';
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
