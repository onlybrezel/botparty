import Capacitor
import UIKit

/// What www/app.js can ask for.
final class PhonePlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "PhonePlugin"
    let jsName = "Phone"
    let pluginMethods = ["show", "ready", "website", "retry", "tap", "buzz", "save"].compactMap {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }

    private weak var site: SiteViewController?
    private let light = UIImpactFeedbackGenerator(style: .light)
    private let strong = UINotificationFeedbackGenerator()

    init(site: SiteViewController) {
        self.site = site
        super.init()
    }

    @objc func show(_ call: CAPPluginCall) {
        let look = Look(
            fullscreen: call.getBool("fullscreen", false),
            hideBars: call.getBool("hideBars", false),
            black: call.getBool("black", false),
            dark: call.getBool("dark", false),
            theme: Theme(rawValue: call.getString("theme", "")) ?? .system,
            awake: call.getBool("awake", false)
        )
        answer(call) { $0.main?.show(look) }
    }

    @objc func ready(_ call: CAPPluginCall) {
        answer(call) { $0.main?.ready() }
    }

    @objc func website(_ call: CAPPluginCall) {
        call.resolve(["address": bridge?.config.serverURL.absoluteString ?? ""])
    }

    @objc func retry(_ call: CAPPluginCall) {
        answer(call) { $0.retry() }
    }

    @objc func tap(_ call: CAPPluginCall) {
        answer(call) { _ in self.light.impactOccurred() }
    }

    @objc func buzz(_ call: CAPPluginCall) {
        answer(call) { _ in self.strong.notificationOccurred(.success) }
    }

    @objc func save(_ call: CAPPluginCall) {
        let name = (call.getString("name", "botparty.txt") as NSString).lastPathComponent
        let text = call.getString("text", "")
        answer(call) { site in
            let file = FileManager.default.temporaryDirectory.appendingPathComponent(name)
            guard (try? text.write(to: file, atomically: true, encoding: .utf8)) != nil else { return }
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            self.setCenteredPopover(sheet)
            site.present(sheet, animated: true)
        }
    }

    private func answer(_ call: CAPPluginCall, _ work: @escaping (SiteViewController) -> Void) {
        DispatchQueue.main.async {
            if let site = self.site { work(site) }
            call.resolve()
        }
    }
}
