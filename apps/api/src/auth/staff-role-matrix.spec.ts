import { Role } from '@botparty/shared';
import { ROLES_KEY } from './decorators/roles.decorator';
import { UsersController } from '../users/users.controller';
import { RobotsController } from '../robots/robots.controller';
import { BillingController } from '../billing/billing.controller';
import { PayoutsController } from '../earnings/payouts.controller';
import { ReportsController } from '../moderation/reports.controller';
import { ModerationController } from '../moderation/moderation.controller';
import { StaffController } from '../moderation/staff.controller';
import { SiteController } from '../site/site.controller';

function roles(controller: { prototype: object }, method: string): Role[] {
  const handler: unknown = Reflect.get(controller.prototype, method);
  if (typeof handler !== 'function') throw new Error(`Missing controller method: ${method}`);
  return Reflect.getMetadata(ROLES_KEY, handler) ?? Reflect.getMetadata(ROLES_KEY, controller) ?? [];
}

describe('staff capability matrix', () => {
  it.each<[{ prototype: object }, string]>([
    [UsersController, 'updateAdminUser'],
    [UsersController, 'deleteAdminUser'],
    [RobotsController, 'updateAsStaff'],
    [RobotsController, 'deleteAsStaff'],
    [BillingController, 'listWebhookEvents'],
    [BillingController, 'replayWebhookEvent'],
    [PayoutsController, 'listReview'],
    [PayoutsController, 'approve'],
    [PayoutsController, 'reject'],
    [PayoutsController, 'markPaid'],
    [PayoutsController, 'revealDestination'],
    [ModerationController, 'getAdminRobotRecordingStatus'],
    [ModerationController, 'startAdminRobotRecording'],
    [ModerationController, 'stopAdminRobotRecording'],
    [ModerationController, 'listAdminRecordings'],
    [StaffController, 'signOut'],
    [SiteController, 'getSettings'],
    [SiteController, 'saveSettings'],
  ])('%s.%s is restricted to administrators', (controller, method) => {
    expect(roles(controller, method)).toEqual([Role.ADMIN]);
  });

  it.each<[{ prototype: object }, string]>([
    [UsersController, 'getAdminUsers'],
    [ModerationController, 'getAdminOverview'],
    [ModerationController, 'removeChat'],
    [ModerationController, 'takeRobotOffline'],
    [ModerationController, 'allowRobotAgain'],
    [ReportsController, 'list'],
    [ReportsController, 'setStatus'],
    [StaffController, 'getSummary'],
    [StaffController, 'listChat'],
    [StaffController, 'removeMessage'],
    [StaffController, 'getPerson'],
    [StaffController, 'messagePerson'],
    [StaffController, 'messageOwner'],
    [StaffController, 'getLog'],
    [ModerationController, 'getAdminProfanityOverview'],
  ])('%s.%s remains available to the moderation role', (controller, method) => {
    expect(roles(controller, method)).toEqual([Role.ADMIN, Role.MOD]);
  });
});
