import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let main = MainViewController()
        let window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = Theme.saved.style
        window.rootViewController = main
        window.makeKeyAndVisible()
        self.window = window
        options.userActivities.forEach { main.open($0.webpageURL) }
    }

    /// A link to the website was tapped in another app.
    func scene(_ scene: UIScene, continue activity: NSUserActivity) {
        (window?.rootViewController as? MainViewController)?.open(activity.webpageURL)
    }
}
