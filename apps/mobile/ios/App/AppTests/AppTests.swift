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
        app.buttons["Forward"].press(forDuration: 1)
        picture("stage")

        app.buttons["Close"].tap()
        wait(for: "the phone to turn back") { !self.isSideways }
        XCTAssert(fullscreen.waitForExistence(timeout: 10))
        picture("room-after-stage")
    }

    func testNoConnection() {
        open("http://localhost:8124")
        let retry = app.buttons["Try again"]
        XCTAssert(retry.waitForExistence(timeout: 30))
        picture("offline")
        retry.tap()
        XCTAssert(retry.waitForExistence(timeout: 30))
        XCTAssert(retry.isEnabled)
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
