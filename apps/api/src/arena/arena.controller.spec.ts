import { JwtService } from '@nestjs/jwt';
import { ArenaController } from './arena.controller';

const jwt = new JwtService({ secret: 'sign-in', signOptions: { expiresIn: '15m' } });
const controller = new ArenaController(jwt, { getOrThrow: () => 'sign-in' });

function nameFor(uri?: string) {
  const reply = { header: jest.fn() };
  controller.name(uri, reply);
  return reply.header.mock.calls;
}

describe('ArenaController', () => {
  it('gives the name of the account to the game', () => {
    const { ticket } = controller.ticket('anna');
    expect(nameFor(`/arena/ws?match=2&ticket=${ticket}`)).toEqual([['X-Arena-Name', 'anna']]);
  });

  it('lets everybody else in without a name', () => {
    const late = jwt.sign({ name: 'anna' }, { secret: 'sign-in:arena', expiresIn: -1 });
    const signIn = jwt.sign({ name: 'anna', username: 'anna' });
    for (const uri of [undefined, '/arena/ws', '/arena/ws?ticket=x', `/arena/ws?ticket=${late}`, `/arena/ws?ticket=${signIn}`]) {
      expect(nameFor(uri)).toEqual([]);
    }
  });

  it('gives out tickets that are no sign-in', () => {
    expect(() => jwt.verify(controller.ticket('anna').ticket)).toThrow();
  });
});
