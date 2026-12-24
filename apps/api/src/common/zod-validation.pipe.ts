import { Injectable, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { parseInput } from './input-error';

@Injectable()
export class ZodValidationPipe<T> implements PipeTransform {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    return parseInput(this.schema, value);
  }
}
