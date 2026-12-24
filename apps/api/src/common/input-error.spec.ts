import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { createRobotSchema, registerSchema } from '@botparty/shared';
import { EnqueueActionDto } from '../robots/robots.dto';
import { classValidationError, parseInput } from './input-error';

function responseOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof BadRequestException) return error.getResponse();
    throw error;
  }
  throw new Error('Expected a bad request');
}

describe('input errors', () => {
  it.each([
    [{ name: '' }, { field: 'name', message: 'Enter a name.' }],
    [{}, { field: 'name', message: 'Name is missing.' }],
    [{ name: 'x'.repeat(65) }, { field: 'name', message: 'Name can have at most 64 characters.' }],
    [{ name: 'Rover', maxTurnTime: 5 }, { field: 'maxTurnTime', message: 'A turn must last at least 10 seconds.' }],
    [{ name: 'Rover', accessMode: 'NOPE' }, { field: 'accessMode', message: 'Access mode is not valid.' }],
    [{ name: 'Rover', acl: { video: 'X' } }, { field: 'acl.video', message: 'Video is not valid.' }],
    [null, { field: '', message: 'Input is not valid.' }],
  ])('names the field and the problem for %j', (body, expected) => {
    expect(responseOf(() => parseInput(createRobotSchema, body))).toEqual({ statusCode: 400, ...expected });
  });

  it('keeps messages written for a field', () => {
    expect(responseOf(() => parseInput(registerSchema, { username: 'a b c' }))).toMatchObject({
      field: 'username',
      message: 'Only alphanumeric, hyphens, and underscores',
    });
  });

  it('uses the same format for class based request types', async () => {
    const pipe = new ValidationPipe({ whitelist: true, exceptionFactory: classValidationError });
    await expect(
      pipe.transform({ type: 'update_client' }, { type: 'body', metatype: EnqueueActionDto }),
    ).rejects.toMatchObject({ response: { statusCode: 400, field: 'type', message: expect.any(String) } });
  });
});
