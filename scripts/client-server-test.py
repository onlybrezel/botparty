"""Drives the real robot client over the real server and checks that its video arrives.

Runs in a container next to the video server, started by test-client-server.sh.
"""

import asyncio
import json
import os
import sys
import time
import uuid
from pathlib import Path

import aiohttp
from livekit import rtc

SITE = "http://nginx"
API = f"{SITE}/api/v1"
PASSWORD = os.environ["USER_PASSWORD"]
WORK = Path("/tmp/robot")
MOVES = WORK / "moves.log"
failed = []

CONFIG = """
server:
  claim_token: "{token}"
  url: http://nginx
  allow_insecure: true
camera:
  device: test
  width: 640
  height: 360
  fps: 15
hardware:
  type: custom
"""
ROBOT = f"""
import time

def note(name):
    with open({str(MOVES)!r}, "a") as file:
        file.write(f"{{time.time()}} {{name}}\\n")

def stop(robot): note("stop")
def forward(robot): note("forward")
def left(robot): note("left")
"""


def check(name, good, detail=""):
    print(f"{'ok    ' if good else 'FAILED'} {name}{'' if good or detail == '' else f'  ({detail})'}", flush=True)
    if not good:
        failed.append(name)


def moves(since):
    lines = MOVES.read_text().splitlines() if MOVES.exists() else []
    return [name for when, name in (line.split() for line in lines) if float(when) >= since]


async def until(condition, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        await asyncio.sleep(0.05)
    return False


class User:
    async def sign_in(self, name):
        self.events = []
        self.http = aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar())
        answer = {"email": f"{name}@botparty.test", "password": PASSWORD}
        async with self.http.post(f"{API}/auth/login", json=answer, headers={"Origin": SITE}) as response:
            self.token = (await response.json())["accessToken"]
        return self

    async def call(self, method, path, body=None):
        headers = {"Authorization": f"Bearer {self.token}"}
        async with self.http.request(method, API + path, json=body, headers=headers) as response:
            text = await response.text()
            if response.status >= 400:
                raise RuntimeError(f"{method} {path}: {response.status} {text[:300]}")
            return json.loads(text) if text else None

    async def enter(self, robot_id):
        self.robot_id = robot_id
        self.socket = await self.http.ws_connect(f"{SITE}/ws", headers={"Origin": SITE})
        self.reader = asyncio.create_task(self.read())
        await self.send("room:join", {"protocolVersion": 1, "accessToken": self.token})
        buttons = await self.call("GET", f"/controls/robot/{robot_id}")
        self.buttons = {button["command"]: button["id"] for button in buttons}

    async def read(self):
        async for message in self.socket:
            self.events.append(json.loads(message.data))

    async def send(self, event, data):
        await self.socket.send_json({"event": event, "data": {"robotId": self.robot_id, **data}})

    async def press(self, command):
        data = {"commandId": str(uuid.uuid4()), "command": command, "timestamp": int(time.time() * 1000)}
        if command in self.buttons:
            data["buttonId"] = self.buttons[command]
        await self.send("control:command", data)

    async def hold(self, command, seconds):
        """Press and hold like the website does: repeat until it is released."""
        started = time.time()
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            await self.press(command)
            await asyncio.sleep(0.2)
        return command in moves(started)


async def count_pictures(user, path, seconds):
    access = await user.call("POST", path, {})
    room, counted, tasks = rtc.Room(), [0], []

    async def count(track):
        async for _ in rtc.VideoStream(track):
            counted[0] += 1

    @room.on("track_subscribed")
    def subscribed(track, *_):
        if track.kind == rtc.TrackKind.KIND_VIDEO:
            tasks.append(asyncio.create_task(count(track)))

    await asyncio.wait_for(room.connect(access["livekitUrl"], access["token"]), 15)
    await until(lambda: counted[0] > 20, seconds)
    await room.disconnect()
    return counted[0]


async def join_queue(user, robot_id):
    """Possible as soon as the robot is online."""
    end = time.monotonic() + 40
    while True:
        try:
            return await user.call("POST", f"/queue/{robot_id}/join", {})
        except RuntimeError:
            if time.monotonic() > end:
                raise
            await asyncio.sleep(0.5)


async def main():
    owner = await User().sign_in("owner")
    viewer = await User().sign_in("viewer")
    robots = await owner.call("GET", "/robots/my")
    robots = robots if isinstance(robots, list) else robots["items"]
    robot_id = next(robot["id"] for robot in robots if robot["visibility"] == "PUBLIC")
    token = (await owner.call("POST", f"/robots/{robot_id}/regenerate-token", {}))["claimToken"]

    await owner.call("PUT", f"/robots/{robot_id}", {"acl": {"video": "ALL"}})

    WORK.mkdir()
    (WORK / "config.yaml").write_text(CONFIG.format(token=token))
    (WORK / "config.yaml").chmod(0o600)
    (WORK / "robot.py").write_text(ROBOT)
    with (WORK / "client.log").open("w") as log:
        client = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "botparty_robot", "--config", str(WORK / "config.yaml"),
            cwd=WORK, stdout=log, stderr=log,
            env={**os.environ, "BOTPARTY_STATE_DIR": str(WORK / "state")},
        )

    await viewer.enter(robot_id)
    try:
        await join_queue(viewer, robot_id)
        started = time.time()
        while time.time() - started < 40 and not await viewer.hold("forward", 0.5):
            pass
        check("a viewer drives the robot", "forward" in moves(started), viewer.events[-2:])

        released = time.time()
        await viewer.press("stop")
        check("letting go stops it at once", await until(lambda: "stop" in moves(released), 1.5), moves(released))
        check("driving on works after a stop", await viewer.hold("left", 1))
        await viewer.press("stop")

        paths = [f"/livekit/token/viewer/{robot_id}"] + [f"/livekit/token/viewer-public/{robot_id}"] * 5
        pictures = await asyncio.gather(*(count_pictures(viewer, path, 20) for path in paths))
        check("the video arrives at six viewers", min(pictures) > 20, f"pictures: {pictures}")

        await viewer.hold("forward", 0.6)
        stopped = time.time()
        await viewer.send("control:emergency-stop", {})
        check("the emergency stop stops it", await until(lambda: "stop" in moves(stopped), 1), moves(stopped))
        await asyncio.sleep(0.5)
        check("it stays stopped", not await viewer.hold("forward", 1))
        await owner.call("POST", f"/robots/{robot_id}/actions", {"type": "reset_safety"})
        await join_queue(viewer, robot_id)  # the emergency stop ended the turn
        end = time.monotonic() + 40
        moving = False
        while not moving and time.monotonic() < end:
            moving = await viewer.hold("forward", 0.5)
        check("the owner can release it", moving, viewer.events[-2:])

        ended = time.time()
        await viewer.call("DELETE", f"/queue/{robot_id}/leave")
        check("giving up the turn stops it", await until(lambda: "stop" in moves(ended), 2), moves(ended))
    finally:
        if client.returncode is not None:
            check("the client keeps running", False, f"ended with {client.returncode}")
        else:
            client.terminate()
            await client.wait()
        if failed or sys.exc_info()[0]:
            print("\nRobot client:\n" + "\n".join((WORK / "client.log").read_text().splitlines()[-60:]))
    await owner.http.close()
    await viewer.http.close()


asyncio.run(main())
sys.exit(1 if failed else 0)
