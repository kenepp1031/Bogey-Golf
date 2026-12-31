import CoreLocation
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: session.role)
        c.delegateClass = SceneDelegate.self
        return c
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        window = UIWindow(windowScene: scene)
        window?.rootViewController = GolfScreen()
        window?.makeKeyAndVisible()
    }
}

/// The course and all screens are the files in the app folder, shipped inside the app so they work with no signal.
/// This screen adds what a web page can't do well on its own: the phone's GPS, a screen that stays on, and safe saving.
final class GolfScreen: UIViewController, WKNavigationDelegate, WKScriptMessageHandler, CLLocationManagerDelegate {
    private let start = URL(string: "bogey://app/index.html")!
    private let gps = CLLocationManager()
    private var web: WKWebView!
    private var tracking = false
    private var lightText = true

    /// Second copy of the rounds. iOS may clear a web page's storage when the phone is full, but not this file.
    private static let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    private static let saved = folder.appendingPathComponent("bogey-golf-save.json")

    override var preferredStatusBarStyle: UIStatusBarStyle { lightText ? .lightContent : .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 18 / 255, green: 38 / 255, blue: 31 / 255, alpha: 1)
        gps.delegate = self
        gps.desiredAccuracy = kCLLocationAccuracyBest
        gps.activityType = .fitness

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleFiles(), forURLScheme: "bogey")
        config.userContentController.add(self, name: "phone")
        web = WKWebView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        view.addSubview(web)
        load()
    }

    private func load() {
        stopGps()
        let c = web.configuration.userContentController
        c.removeAllUserScripts()
        let text = (try? String(contentsOf: Self.saved, encoding: .utf8)) ?? ""
        let list = (try? JSONSerialization.data(withJSONObject: [text])).flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        c.addUserScript(WKUserScript(source: Self.bridge.replacingOccurrences(of: "__SAVED__", with: list),
                                     injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web.load(URLRequest(url: start))
    }

    private static let bridge = """
    (() => {
      const KEY = 'arrowhead-golf-v1', saved = __SAVED__[0], phone = m => webkit.messageHandlers.phone.postMessage(m);
      if (saved) try { localStorage.setItem(KEY, saved); } catch (e) {}
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) { if (k === KEY) phone({ do: 'save', text: String(v) }); return set.call(this, k, v); };
      let next = 1; const watchers = new Map();
      const geo = {
        watchPosition(ok, no) { const id = next++; watchers.set(id, [ok, no]); phone({ do: 'gps', on: true }); return id; },
        clearWatch(id) { watchers.delete(id); if (!watchers.size) phone({ do: 'gps', on: false }); },
        getCurrentPosition(ok, no) { const id = geo.watchPosition(p => { geo.clearWatch(id); ok(p); }, e => { geo.clearWatch(id); no && no(e); }); }
      };
      Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
      window.__fix = (latitude, longitude, accuracy) => [...watchers.values()].forEach(w => w[0]({ coords: { latitude, longitude, accuracy }, timestamp: Date.now() }));
      window.__noFix = code => [...watchers.values()].forEach(w => w[1] && w[1]({ code }));
      Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
      Object.defineProperty(navigator, 'share', { value: async d => { const f = d.files[0]; phone({ do: 'share', name: f.name, text: await f.text() }); }, configurable: true });
      // clock and battery icons: light on dark screens, dark on light ones
      let last; const bar = () => { let e = document.elementFromPoint(innerWidth / 2, 4), c;
        for (; e; e = e.parentElement) { c = getComputedStyle(e).backgroundColor.match(/[\\d.]+/g); if (c && (c.length < 4 || +c[3] > .5)) break; }
        const light = !c || (+c[0] + +c[1] + +c[2]) < 380; if (light !== last) phone({ do: 'bar', light: last = light }); };
      addEventListener('load', () => { bar(); setInterval(bar, 700); }); addEventListener('click', () => setTimeout(bar, 60), true);
    })();
    """

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let m = message.body as? [String: Any], let what = m["do"] as? String else { return }
        switch what {
        case "save":
            if let t = m["text"] as? String { try? Data(t.utf8).write(to: Self.saved, options: .atomic) }
        case "gps":
            (m["on"] as? Bool ?? false) ? startGps() : stopGps()
        case "bar":
            lightText = m["light"] as? Bool ?? true
            setNeedsStatusBarAppearanceUpdate()
        case "share":
            guard let t = m["text"] as? String, let n = m["name"] as? String else { return }
            let file = FileManager.default.temporaryDirectory.appendingPathComponent((n as NSString).lastPathComponent)
            guard (try? Data(t.utf8).write(to: file, options: .atomic)) != nil else { return }
            present(UIActivityViewController(activityItems: [file], applicationActivities: nil), animated: true)
        default: break
        }
    }

    // MARK: GPS, on only while a round is being played

    private func startGps() {
        tracking = true
        UIApplication.shared.isIdleTimerDisabled = true
        locationManagerDidChangeAuthorization(gps)
    }

    private func stopGps() {
        tracking = false
        UIApplication.shared.isIdleTimerDisabled = false
        gps.stopUpdatingLocation()
    }

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        guard tracking else { return }
        switch m.authorizationStatus {
        case .notDetermined: m.requestWhenInUseAuthorization()
        case .denied, .restricted: web.evaluateJavaScript("window.__noFix(1)")
        default: m.startUpdatingLocation()
        }
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations all: [CLLocation]) {
        guard tracking, let p = all.last, p.horizontalAccuracy >= 0, abs(p.timestamp.timeIntervalSinceNow) < 15 else { return }
        web.evaluateJavaScript("window.__fix(\(p.coordinate.latitude), \(p.coordinate.longitude), \(p.horizontalAccuracy))")
    }

    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        guard tracking else { return }
        web.evaluateJavaScript("window.__noFix(\((error as? CLError)?.code == .denied ? 1 : 2))")
    }

    // MARK: Page

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let u = action.request.url
        decisionHandler(u?.scheme == "bogey" || u?.scheme == "about" || u?.scheme == "blob" ? .allow : .cancel)
    }

    /// iOS closed the page to free memory: bring it back with the newest save.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }

    #if DEBUG
    /// Plays one shot in the simulator during the GitHub build. Not in the real app.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-check"), i + 1 < args.count else { return }
        let js = """
        const T = ms => new Promise(r => setTimeout(r, ms)), q = s => document.querySelector(s), text = () => document.body.innerText;
        const until = async (f, s) => { for (let k = 0; k < s * 4; k++) { if (f()) return true; await T(250); } return false; };
        const out = {}, yards = () => +(text().match(/Back\\s*\\d+\\s+(\\d+)/) || [])[1];
        out.loaded = await until(() => !q('#load'), 60);
        if (mode === 'play') {
          q('[data-course=blue]').click(); q('[data-p=start]').click();
          out.gps = await until(() => text().includes('GPS within'), 30); await T(2500); out.before = yards();
          q('[data-a=shot]').click(); q('#sheet [data-id=DR]').click();
          out.moved = await until(() => yards() < out.before - 100, 60); await T(8000); out.after = yards();
          q('[data-a=shot]').click(); q('#sheet [data-id="7I"]').click(); await T(500);
          out.shots = [...document.querySelectorAll('[data-shot]')].map(e => e.innerText);
        } else { await T(2500); out.shots = [...document.querySelectorAll('[data-shot]')].map(e => e.innerText); }
        out.webgl = !!q('canvas');
        return JSON.stringify(out);
        """
        web.callAsyncJavaScript(js, arguments: ["mode": args[i + 1]], in: nil, in: .page) { r in
            let t: String
            switch r { case .success(let v): t = v as? String ?? "nothing"; case .failure(let e): t = "error \(e)" }
            try? t.write(to: Self.folder.appendingPathComponent("check-\(args[i + 1]).txt"), atomically: true, encoding: .utf8)
        }
    }
    #endif
}

/// Serves the app folder inside the app as bogey://app/…
final class BundleFiles: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.bundleURL.appendingPathComponent("app").standardizedFileURL
    private let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "json": "application/json",
                         "webmanifest": "application/manifest+json", "png": "image/png", "webp": "image/webp"]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let head = ["Content-Type": types[file.pathExtension] ?? "application/octet-stream", "Content-Length": String(data.count),
                    "Access-Control-Allow-Origin": "*"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: head)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
