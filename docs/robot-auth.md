# How a robot signs in

1. The owner copies the **claim token** (the website calls it connection code) from the dashboard into the robot client's configuration.
   The server stores only its SHA-256 hash and shows the token once.
2. The robot client sends it to `POST /api/v1/robots/claim` together with its **device key**, which it
   creates itself on first start (at least 32 characters).
3. The first claim ties the robot to that device. Another device with the same claim token gets 403.
4. The answer contains a **robot token** that is valid for 15 minutes, the video address and the
   video tokens. The robot client uses the robot token for `POST /api/v1/robots/heartbeat`
   (`Authorization: Bearer ...`) and for `robot:claim` on the WebSocket, and claims again before it
   expires.

The robot token is a JWT signed with `robot_jwt_secret`: `{ sub, scope: "robot", deviceHash,
tokenVersion }`. Every use checks signature, expiry, device and token version.

## New claim token

**New connection code** in the dashboard cuts off the old token and the tied device at once. Do this when
the token has leaked or the robot gets a new computer, then enter the new token on the robot.

A token that was never used expires after 90 days; once it is tied to a device it stays valid. It is a password: keep the configuration file readable only for the
robot client, which its installer does.
