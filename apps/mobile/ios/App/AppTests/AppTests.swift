import Network
import XCTest

/// Starts the app in the simulator. The pictures go to the folder in SCREENSHOTS.
final class AppTests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    func testWebsite() {
        app.launch()
        XCTAssert(app.buttons["Open navigation menu"].waitForExistence(timeout: 60))
        picture("home")

        app.links["Sign in"].firstMatch.tap()
        let email = app.webViews.textFields.firstMatch
        XCTAssert(email.waitForExistence(timeout: 30))
        email.tap()
        XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        email.typeText("somebody")
        app.webViews.secureTextFields.firstMatch.tap()
        Thread.sleep(forTimeInterval: 3)
        picture("sign-in")
        XCTAssert(app.webViews.secureTextFields.firstMatch.isHittable)

        app.terminate()
        app.launch()
        picture("start")
        XCTAssert(app.buttons["Open navigation menu"].waitForExistence(timeout: 60))
        app.buttons["Open navigation menu"].tap()
        XCTAssert(app.buttons["Close navigation menu"].waitForExistence(timeout: 10))
        picture("menu")
        XCUIDevice.shared.orientation = .landscapeLeft
        picture("home-sideways")
    }

    func testStage() {
        open("http://localhost:8123/stage.html")
        let fullscreen = app.buttons["Fullscreen"]
        XCTAssert(fullscreen.waitForExistence(timeout: 30))
        picture("room")

        fullscreen.tap()
        XCTAssert(app.buttons["Close"].waitForExistence(timeout: 10))
        wait(for: "the phone to turn") { self.isSideways }
        app.buttons["Forward"].press(forDuration: 2)
        picture("stage")
        // The menu for selected text.
        XCTAssertFalse(app.descendants(matching: .any)["Copy"].exists)

        app.buttons["Close"].tap()
        wait(for: "the phone to turn back") { !self.isSideways }
        XCTAssert(fullscreen.waitForExistence(timeout: 10))
        picture("room-after-stage")
    }

    func testNoConnection() throws {
        open("http://localhost:8124")
        let retry = app.buttons["Try again"]
        XCTAssert(retry.waitForExistence(timeout: 30))
        picture("offline")
        retry.tap()
        wait(for: "the button") { retry.exists && retry.isEnabled }

        // Nobody touches the phone, the website is just there again.
        let website = try startWebsite(port: 8124)
        defer { website.cancel() }
        XCTAssert(app.staticTexts["Back again"].waitForExistence(timeout: 30))
    }

    /// Answers every address with a page, and the addresses of pictures with a picture.
    private func startWebsite(port: NWEndpoint.Port) throws -> NWListener {
        let picture = Data(base64Encoded: "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")!
        let listener = try NWListener(using: .tcp, on: port)
        listener.newConnectionHandler = { connection in
            connection.start(queue: .global())
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { request, _, _, _ in
                let isPicture = String(decoding: request ?? Data(), as: UTF8.self).hasPrefix("GET /brand/")
                let body = isPicture ? picture : Data("<!doctype html><title>Website</title><p>Back again</p>".utf8)
                let head = "HTTP/1.1 200 OK\r\nContent-Type: \(isPicture ? "image/gif" : "text/html")\r\n"
                    + "Content-Length: \(body.count)\r\nConnection: close\r\n\r\n"
                connection.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in connection.cancel() })
            }
        }
        listener.start(queue: .global())
        return listener
    }

    private var isSideways: Bool { app.windows.firstMatch.frame.width > app.windows.firstMatch.frame.height }

    private func open(_ address: String) {
        app.launchEnvironment["BOTPARTY_APP_URL"] = address
        app.launch()
    }

    private func wait(for what: String, until done: @escaping () -> Bool) {
        let result = XCTWaiter.wait(for: [expectation(for: .init { _, _ in done() }, evaluatedWith: nil)], timeout: 10)
        XCTAssertEqual(result, .completed, "Waited for \(what)")
    }

    private func picture(_ name: String) {
        guard let folder = ProcessInfo.processInfo.environment["SCREENSHOTS"] else { return }
        Thread.sleep(forTimeInterval: 1)
        let file = URL(fileURLWithPath: folder).appendingPathComponent("\(UIDevice.current.name) \(name).png")
        XCTAssertNoThrow(try XCUIScreen.main.screenshot().pngRepresentation.write(to: file))
    }
}
