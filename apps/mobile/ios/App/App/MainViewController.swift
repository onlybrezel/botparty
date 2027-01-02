import Capacitor
import UIKit
import WebKit

/// The colours chosen in the settings of the website. Saved, so the next start already has them.
enum Theme: String {
    case system, dark, light

    private static let key = "theme"

    static var saved: Theme {
        get { UserDefaults.standard.string(forKey: key).flatMap(Theme.init) ?? .system }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: key) }
    }

    var style: UIUserInterfaceStyle {
        switch self {
        case .system: return .unspecified
        case .dark: return .dark
        case .light: return .light
        }
    }
}

/// What the page on the screen wants, see www/app.js.
struct Look {
    var fullscreen = false
    var hideBars = false
    var black = false
    var dark = false
    var theme = Theme.system
    var awake = false
}

/// Keeps the website clear of the notch and the bars and gives it the whole screen when it asks for it.
final class MainViewController: UIViewController {
    private static let firstPageSeconds = 20.0

    private let site = SiteViewController()
    private let cover = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()!.view!
    private var look = Look()
    private var besideBars: [NSLayoutConstraint] = []
    private var behindBars: [NSLayoutConstraint] = []
    private var timeout: Timer?

    private var page: WKWebView { site.webView! }

    override func viewDidLoad() {
        super.viewDidLoad()
        UIDevice.current.beginGeneratingDeviceOrientationNotifications()
        view.backgroundColor = UIColor(named: "Background")

        site.main = self
        addChild(site)
        let content = site.view!
        content.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(content)
        site.didMove(toParent: self)
        let safe = view.safeAreaLayoutGuide
        besideBars = [
            content.topAnchor.constraint(equalTo: safe.topAnchor),
            content.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ]
        behindBars = [
            content.topAnchor.constraint(equalTo: view.topAnchor),
            content.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ]
        NSLayoutConstraint.activate(besideBars + [
            content.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
        ])

        cover.frame = view.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(cover)
        timeout = .scheduledTimer(withTimeInterval: Self.firstPageSeconds, repeats: false) { [weak self] _ in
            guard let self else { return }
            // A page that is only slow goes on loading.
            if self.page.backForwardList.currentItem == nil { self.site.showOffline() } else { self.ready() }
        }
    }

    /// Only addresses of the website are opened.
    func open(_ address: URL?) {
        loadViewIfNeeded()
        guard let address, let site = site.bridge?.config.serverURL,
              address.scheme == site.scheme, address.host == site.host, address.port == site.port
        else { return }
        page.load(URLRequest(url: address))
    }

    // MARK: - Screen

    /// The first page is on the screen.
    func ready() {
        timeout?.invalidate()
        guard cover.superview != nil else { return }
        UIView.animate(withDuration: 0.15, animations: { self.cover.alpha = 0 }, completion: { _ in
            self.cover.removeFromSuperview()
            self.setNeedsStatusBarAppearanceUpdate()
        })
    }

    func show(_ next: Look) {
        let wasFullscreen = look.fullscreen
        look = next

        view.backgroundColor = look.black
            ? .black
            : UIColor(named: "Background")?.resolvedColor(with: .init(userInterfaceStyle: look.dark ? .dark : .light))
        NSLayoutConstraint.deactivate(look.hideBars ? besideBars : behindBars)
        NSLayoutConstraint.activate(look.hideBars ? behindBars : besideBars)
        page.allowsBackForwardNavigationGestures = !look.hideBars
        UIApplication.shared.isIdleTimerDisabled = look.awake
        if Theme.saved != look.theme { Theme.saved = look.theme }
        view.window?.overrideUserInterfaceStyle = look.theme.style

        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        if wasFullscreen != look.fullscreen { turn() }
    }

    /// Fullscreen is always on its side. After it the phone goes back to how it is held.
    private func turn() {
        setNeedsUpdateOfSupportedInterfaceOrientations()
        let onItsSide = look.fullscreen || UIDevice.current.orientation.isLandscape
        guard traitCollection.userInterfaceIdiom == .phone else { return }
        view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: onItsSide ? .landscape : .portrait))
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        if look.fullscreen { return .landscape }
        return traitCollection.userInterfaceIdiom == .phone ? .allButUpsideDown : .all
    }

    override var prefersStatusBarHidden: Bool { look.hideBars }
    override var preferredStatusBarStyle: UIStatusBarStyle {
        guard cover.superview == nil else { return .default }
        return look.dark || look.black ? .lightContent : .darkContent
    }
    override var prefersHomeIndicatorAutoHidden: Bool { look.hideBars }
    /// A thumb on the controls must not open the control centre or leave the app.
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { look.hideBars ? .all : [] }
}

/// The website.
final class SiteViewController: CAPBridgeViewController {
    weak var main: MainViewController?
    private var navigation: SiteNavigation?

    #if DEBUG
    /// The tests open other addresses with the same build.
    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        if let address = ProcessInfo.processInfo.environment["BOTPARTY_APP_URL"] { descriptor.serverURL = address }
        return descriptor
    }
    #endif

    override func capacitorDidLoad() {
        guard let webView, let capacitor = webView.navigationDelegate as? (NSObject & WKNavigationDelegate),
              let script = Bundle.main.url(forResource: "app", withExtension: "js", subdirectory: "public"),
              let source = try? String(contentsOf: script, encoding: .utf8)
        else { fatalError("www/app.js is missing. Run \"cap sync\".") }

        let navigation = SiteNavigation(site: self, capacitor: capacitor)
        self.navigation = navigation
        webView.navigationDelegate = navigation
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear

        bridge?.registerPluginInstance(PhonePlugin(site: self))
        webView.configuration.userContentController.addUserScript(
            WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
    }

    /// Shows the page for a missing connection under the address that did not load, so "Try again" and "back" work.
    func showOffline(_ address: URL? = nil) {
        guard let webView, let website = bridge?.config.serverURL,
              let file = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "public"),
              let html = try? String(contentsOf: file, encoding: .utf8)
        else { return }
        webView.stopLoading()
        webView.loadSimulatedRequest(URLRequest(url: address ?? webView.url ?? website), responseHTML: html)
    }

    func retry() {
        guard let webView, let address = webView.url ?? bridge?.config.serverURL else { return }
        webView.load(URLRequest(url: address))
    }
}

/// Capacitor shows its error page also for loads that were only cancelled. Everything else stays as it is there.
private final class SiteNavigation: NSObject, WKNavigationDelegate {
    private weak var site: SiteViewController?
    private let capacitor: NSObject & WKNavigationDelegate

    init(site: SiteViewController, capacitor: NSObject & WKNavigationDelegate) {
        self.site = site
        self.capacitor = capacitor
    }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || capacitor.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? { capacitor }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        let status = (response.response as? HTTPURLResponse)?.statusCode ?? 200
        guard response.isForMainFrame, (502...504).contains(status) else { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        site?.showOffline(response.response.url)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    private func failed(_ error: Error) {
        let error = error as NSError
        guard error.domain == NSURLErrorDomain, error.code != NSURLErrorCancelled else { return }
        site?.showOffline(error.userInfo[NSURLErrorFailingURLErrorKey] as? URL)
    }
}
