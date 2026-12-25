import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CopyLine } from '@/components/dashboard/copy-line';
import { INSTALL_COMMAND } from '@/lib/api/owner';

export const metadata: Metadata = {
  title: 'Set up a robot',
  description: 'Connect your robot to BotParty, test it and make it public.',
};

const CLIENT_DOCS = 'https://github.com/onlybrezel/botparty-client/blob/main/docs';

function GuideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium underline">
      {children}
    </a>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4">
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-sm font-bold text-white"
      >
        {number}
      </span>
      <div className="min-w-0 flex-1 space-y-3 pt-1">
        <h2 className="text-lg font-bold">{title}</h2>
        {children}
      </div>
    </li>
  );
}

export default function DocsPage() {
  return (
    <article className="mx-auto max-w-3xl space-y-8 px-4 py-8 text-sm leading-6 sm:text-base sm:leading-7">
      <header className="space-y-2">
        <h1 className="text-[22px] font-bold leading-tight">Set up a robot</h1>
        <p>
          You need a Raspberry Pi 3, 4, 5 or Zero 2 W with Raspberry Pi OS (64-bit), internet and a
          camera. You can start without motors.
        </p>
      </header>

      <ol className="space-y-8">
        <Step number={1} title="Wire the motors">
          <p>
            Switch everything off, then connect the motors to an L298N driver, an Arduino or an
            Adafruit Motor HAT.{' '}
            <GuideLink href={`${CLIENT_DOCS}/first-robot.md#wire-the-motors`}>
              See the wiring
            </GuideLink>
          </p>
        </Step>
        <Step number={2} title="Add the robot here">
          <p>
            Go to{' '}
            <Link href="/dashboard/robots/new" className="font-medium underline">
              Add robot
            </Link>{' '}
            and give it a name. You get a code that is shown only once, so keep the page open.
          </p>
        </Step>
        <Step number={3} title="Install">
          <p>Run this on the Raspberry Pi:</p>
          <CopyLine label="install command" value={INSTALL_COMMAND} />
          <p>
            Paste the code when it asks for the connection code (claim token). It stays hidden while you paste. Then
            choose the camera, the motors, the speaker and the microphone.
          </p>
          <p>To change something later, run this:</p>
          <CopyLine label="setup command" value="sudo botparty-robot setup" />
        </Step>
        <Step number={4} title="Test with the wheels up">
          <p>
            Setup asks you to lift the robot so the wheels turn freely. It turns them for a moment
            and asks what you saw. If a side runs the wrong way, it corrects that or
            tells you which wires to swap.
          </p>
        </Step>
        <Step number={5} title="Drive and go public">
          <p>
            Put the robot on the floor and open its room. Drive a little, then press the emergency
            stop and check that the robot stops. After an emergency stop, only you or a moderator can
            allow driving again.
          </p>
          <p>
            Tick <strong>I tested the emergency stop</strong> on the robot page and press{' '}
            <strong>Make public</strong>. Until then only you can see the robot.
          </p>
        </Step>
      </ol>

      <section id="problems" className="scroll-mt-20 space-y-3 border-t border-[var(--border)] pt-8">
        <h2 className="text-lg font-bold">If something does not work</h2>
        <p>This lists what works and how to fix the rest:</p>
        <CopyLine label="check command" value="sudo botparty-robot check" />
        <p>
          <GuideLink href={`${CLIENT_DOCS}/troubleshooting.md`}>More help</GuideLink>
        </p>
      </section>

      <section id="cameras" className="scroll-mt-20 space-y-3 border-t border-[var(--border)] pt-8">
        <h2 className="text-lg font-bold">Several cameras</h2>
        <p>
          Setup finds all connected cameras. Choose <strong>All of them</strong> and give each a
          name. Viewers see one large and one small picture and can switch.
        </p>
        <p>
          On the robot page under <strong>Advanced</strong>, choose the picture of each camera or
          send only one. USB cameras often share one connection, so use a large picture for only one
          of them.
        </p>
      </section>

      <section id="obs" className="scroll-mt-20 space-y-3 border-t border-[var(--border)] pt-8">
        <h2 className="text-lg font-bold">Add a camera from OBS</h2>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            On the robot page, open <strong>Advanced</strong>, enter a camera name and press{' '}
            <strong>Add camera</strong>.
          </li>
          <li>
            In OBS, open <strong>Settings, Stream</strong>, choose <strong>WHIP</strong> and paste
            the copied address as the server.
          </li>
          <li>
            Under <strong>Output</strong>, set the output mode to <strong>Advanced</strong>. Choose
            H.264, CBR, 2500 kbps, a keyframe interval of 1 second and no B-frames. Turn off the
            stream delay. Otherwise the picture can freeze or fall behind.
          </li>
          <li>Start streaming. If OBS cannot connect, add the camera again with compatibility mode.</li>
        </ol>
      </section>
    </article>
  );
}
