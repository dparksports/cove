// cove-browser — Cove's simplified browser (v0.4a).
//
// Engine: WKWebView = WebKit (the open-source engine behind Safari), shipped
// with macOS — modern HTML/CSS/JS/PDF, zero build cost. What we author is only
// the chrome: unified URL/search bar, navigation, downloads → ~/Cove/Downloads,
// one window per tab (Cmd+N).
//
// usage: cove-browser [url]

import AppKit
import WebKit

let home = FileManager.default.homeDirectoryForCurrentUser
let downloadsDir = home.appendingPathComponent("Cove/Downloads")
try? FileManager.default.createDirectory(at: downloadsDir, withIntermediateDirectories: true)

// transparent, essential ad/tracker blocking — speeds up heavy sites
// (NOT video CDNs: googlevideo.com stays untouched so playback is unaffected)
let blockerDomains = [
    "doubleclick.net", "googlesyndication.com", "googleadservices.com",
    "google-analytics.com", "analytics.google.com", "adservice.google.com",
    "ads.youtube.com", "scorecardresearch.com", "quantserve.com",
    "moatads.com", "everesttech.net", "2mdn.net", "facebook.net",
]
let blockerJSON = "[" + blockerDomains.map { d in
    let filter = ".*" + d.replacingOccurrences(of: ".", with: "[.]")
    return "{\"trigger\":{\"url-filter\":\"\(filter)\"},\"action\":{\"type\":\"block\"}}"
}.joined(separator: ",") + "]"

final class BrowserController: NSObject, WKNavigationDelegate, WKDownloadDelegate, NSTextFieldDelegate {
    let window: NSWindow
    let webView: WKWebView
    let urlField: NSTextField
    let statusField: NSTextField
    let progressBar: NSProgressIndicator
    var progressObservation: NSKeyValueObservation?
    var navStart = Date()
    var layoutHandler: (() -> Void)?

    init(startURL: URL?) {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()

        // compile + attach the ad/tracker rule list (blocks at the WebKit layer)
        let gate = DispatchSemaphore(value: 0)
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "cove-ads-blocker", encodedContentRuleList: blockerJSON
        ) { ruleList, _ in
            if let rl = ruleList {
                cfg.userContentController.add(rl)
            }
            gate.signal()
        }
        _ = gate.wait(timeout: .now() + 5)

        webView = WKWebView(frame: .zero, configuration: cfg)

        let rect = NSRect(x: 0, y: 0, width: 1180, height: 780)
        window = NSWindow(contentRect: rect,
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Cove Browser"
        window.isReleasedWhenClosed = false

        urlField = NSTextField(string: "")
        urlField.placeholderString = "Search or enter address"
        urlField.font = .systemFont(ofSize: 13)

        statusField = NSTextField(labelWithString: "")
        statusField.font = .systemFont(ofSize: 11)
        statusField.textColor = .secondaryLabelColor

        progressBar = NSProgressIndicator()
        progressBar.style = .bar
        progressBar.isIndeterminate = false
        progressBar.minValue = 0
        progressBar.maxValue = 1
        progressBar.isHidden = true

        super.init()

        let back = NSButton(title: "‹", target: self, action: #selector(goBack))
        back.bezelStyle = .rounded
        let fwd = NSButton(title: "›", target: self, action: #selector(goForward))
        fwd.bezelStyle = .rounded
        let reload = NSButton(title: "⟳", target: self, action: #selector(reloadPage))
        reload.bezelStyle = .rounded
        let go = NSButton(title: "→", target: self, action: #selector(fieldSubmitted))
        go.bezelStyle = .rounded
        urlField.target = self
        urlField.action = #selector(fieldSubmitted)
        urlField.delegate = self

        let container = NSView(frame: rect)
        container.autoresizingMask = [.width, .height]
        let bar = NSView()
        bar.addSubview(back)
        bar.addSubview(fwd)
        bar.addSubview(reload)
        bar.addSubview(go)
        bar.addSubview(urlField)
        container.addSubview(bar)
        container.addSubview(webView)
        container.addSubview(statusField)
        container.addSubview(progressBar)
        window.contentView = container

        layoutHandler = { [weak self] in
            guard let self = self else { return }
            let b = container.bounds
            bar.frame = NSRect(x: 0, y: b.height - 44, width: b.width, height: 44)
            back.frame = NSRect(x: 10, y: 9, width: 34, height: 26)
            fwd.frame = NSRect(x: 46, y: 9, width: 34, height: 26)
            reload.frame = NSRect(x: 82, y: 9, width: 34, height: 26)
            go.frame = NSRect(x: b.width - 44, y: 9, width: 34, height: 26)
            urlField.frame = NSRect(x: 124, y: 9, width: b.width - 178, height: 26)
            webView.frame = NSRect(x: 0, y: 20, width: b.width, height: b.height - 64)
            statusField.frame = NSRect(x: 10, y: 3, width: b.width - 20, height: 15)
            progressBar.frame = NSRect(x: 0, y: b.height - 47, width: b.width, height: 4)
        }
        NotificationCenter.default.addObserver(
            forName: NSWindow.didResizeNotification, object: window, queue: nil
        ) { [weak self] _ in self?.layoutHandler?() }
        layoutHandler?()

        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = true

        // progress feedback: estimatedProgress → thin bar under the toolbar
        progressObservation = webView.observe(\.estimatedProgress, options: []) { [weak self] wv, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                let p = wv.estimatedProgress
                self.progressBar.doubleValue = p
                self.progressBar.isHidden = p >= 1.0
            }
        }

        if let u = startURL {
            load(u)
        } else if let start = Self.startPageURL() {
            webView.loadFileURL(start, allowingReadAccessTo: start.deletingLastPathComponent())
        } else {
            load(URL(string: "https://duckduckgo.com")!)
        }
    }

    // NEVER touch Bundle.module here: its generated accessor traps (fatalError
    // → EXC_BREAKPOINT) when the resource .bundle is absent — e.g. running as a
    // bare binary copied into an app bundle without the .bundle next to it.
    // That was the crash-on-launch reported from the Internet button / Cmd+N
    // (both start with no URL argument). Instead: resolve the resource bundle
    // directly next to the executable, else fall back to the search engine.
    static func startPageURL() -> URL? {
        let exeDir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        let direct = exeDir
            .appendingPathComponent("cove-browser_cove-browser.bundle")
            .appendingPathComponent("Contents/Resources/start.html")
        if FileManager.default.fileExists(atPath: direct.path) {
            return direct
        }
        return nil // start page missing → DuckDuckGo home; never trap
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    func load(_ url: URL) {
        urlField.stringValue = url.absoluteString
        webView.load(URLRequest(url: url))
    }

    @objc func goBack() { webView.goBack(nil) }
    @objc func goForward() { webView.goForward(nil) }
    @objc func reloadPage() { webView.reload(nil) }

    @objc func fieldSubmitted() {
        let raw = urlField.stringValue.trimmingCharacters(in: .whitespaces)
        guard !raw.isEmpty else { return }
        let (url, fallbackQuery) = Self.normalize(raw)
        searchFallbackQuery = fallbackQuery
        load(url)
    }

    // bare names → canonical hosts: "youtube" works, no .com needed
    static let hostAliases: [String: String] = [
        "youtube": "https://www.youtube.com",
        "yahoo": "https://www.yahoo.com",
        "gmail": "https://mail.google.com",
        "google": "https://www.google.com",
        "wikipedia": "https://www.wikipedia.org",
        "amazon": "https://www.amazon.com",
        "github": "https://github.com",
        "reddit": "https://www.reddit.com",
        "news": "https://news.ycombinator.com",
        "maps": "https://maps.google.com",
        "translate": "https://translate.google.com",
        "weather": "https://weather.com",
    ]

    var aliasTimer: DispatchWorkItem?

    // exact service-name match ("youtube") → its URL, for no-Return auto-go
    static func aliasTarget(_ raw: String) -> URL? {
        guard let alias = hostAliases[raw.trimmingCharacters(in: .whitespaces).lowercased()] else {
            return nil
        }
        return URL(string: alias)
    }

    @objc func controlTextDidChange(_ obj: Notification) {
        guard (obj.object as? NSTextField) === urlField else { return }
        let raw = urlField.stringValue.trimmingCharacters(in: .whitespaces)
        aliasTimer?.cancel()
        // typing a complete service name ("youtube") opens it after a short
        // pause — no Return needed. Anything else still waits for Enter/Go.
        if let url = Self.aliasTarget(raw) {
            let work = DispatchWorkItem { [weak self] in
                guard let self = self,
                      self.urlField.stringValue.trimmingCharacters(in: .whitespaces) == raw else { return }
                self.searchFallbackQuery = nil
                self.load(url)
            }
            aliasTimer = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: work)
        }
    }

    // "youtube.com" → https://youtube.com · bare name → www.<name>.com
    // (auto-falls back to search if unreachable) · anything else → DuckDuckGo
    static func normalize(_ raw: String) -> (URL, String?) {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        let key = trimmed.lowercased()
        if let alias = hostAliases[key] {
            return (URL(string: alias)!, nil)
        }
        let search = URL(string: "https://duckduckgo.com/?q=\(trimmed.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? trimmed)")!
        let looksLikeURL = !trimmed.contains(" ") &&
            (trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") ||
             trimmed.hasPrefix("file://") || trimmed.contains("."))
        if looksLikeURL {
            if trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") || trimmed.hasPrefix("file://") {
                return (URL(string: trimmed) ?? search, nil)
            }
            return (URL(string: "https://\(trimmed)") ?? search, nil)
        }
        // bare name: try www.<name>.com; on provisional failure → search fallback
        let hostChars = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-")
        let isPlainName = !trimmed.isEmpty &&
            trimmed.lowercased().unicodeScalars.allSatisfy { hostChars.contains($0) }
        guard isPlainName, let u = URL(string: "https://www.\(trimmed).com") else {
            return (search, nil)
        }
        return (u, trimmed)
    }

    var searchFallbackQuery: String? = nil

    func webView(_ webView: WKWebView,
                 didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        if let q = searchFallbackQuery {
            searchFallbackQuery = nil
            statusField.stringValue = "\(q).com unreachable — showing search results"
            var comps = URLComponents(string: "https://duckduckgo.com/search")!
            comps.queryItems = [URLQueryItem(name: "q", value: q)]
            load(comps.url!)
            return
        }
        statusField.stringValue = "Failed: \(error.localizedDescription)"
    }

    // ---- WKNavigationDelegate

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        navStart = Date()
        statusField.stringValue = "Loading…"
        progressBar.doubleValue = 0
        progressBar.isHidden = false
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if let u = webView.url { urlField.stringValue = u.absoluteString }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let secs = String(format: "%.1f", Date().timeIntervalSince(navStart))
        statusField.stringValue = "\(webView.title ?? "") · \(secs)s · ad/tracker blocking on"
        window.title = webView.title ?? "Cove Browser"
        if let u = webView.url { urlField.stringValue = u.absoluteString }
        if ProcessInfo.processInfo.environment["COVE_BROWSER_TIMING"] == "1",
           let u = webView.url {
            let rec: [String: Any] = ["url": u.absoluteString, "seconds": Double(secs) ?? 0]
            if let line = try? JSONSerialization.data(withJSONObject: rec) {
                let p = home.appendingPathComponent("Cove/.cove/browser-timing.jsonl")
                try? FileManager.default.createDirectory(at: p.deletingLastPathComponent(), withIntermediateDirectories: true)
                if let handle = try? FileHandle(forWritingTo: p) {
                    handle.seekToEndOfFile()
                    handle.write(line)
                    handle.write(Data("\n".utf8))
                    try? handle.close()
                } else {
                    try? (line + Data("\n".utf8)).write(to: p)
                }
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        statusField.stringValue = "Failed: \(error.localizedDescription)"
    }

    func webView(_ webView: WKWebView,
                 navigationAction: WKNavigationAction,
                 didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView,
                 navigationResponse: WKNavigationResponse,
                 didBecome download: WKDownload) {
        download.delegate = self
    }

    // ---- WKDownloadDelegate → ~/Cove/Downloads (unique names)

    func download(_ download: WKDownload,
                  decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let safe = suggestedFilename.isEmpty ? "download.bin" : suggestedFilename
        var dest = downloadsDir.appendingPathComponent(safe)
        var n = 2
        while FileManager.default.fileExists(atPath: dest.path) {
            let base = (safe as NSString).deletingPathExtension
            let ext = (safe as NSString).pathExtension
            dest = downloadsDir.appendingPathComponent(ext.isEmpty ? "\(base) (\(n))" : "\(base) (\(n)).\(ext)")
            n += 1
        }
        completionHandler(dest)
    }

    func downloadDidFinish(_ download: WKDownload) {
        statusField.stringValue = "Downloaded → Cove/Downloads"
    }

    func download(_ download: WKDownload, didFailWithError error: Error?) {
        statusField.stringValue = "Download failed: \(error?.localizedDescription ?? "?")"
    }
}

// ------------------------------------------------------------ app bootstrap

let app = NSApplication.shared
app.setActivationPolicy(.regular)

// minimal menu bar; File ▸ New Window spawns another cove-browser instance
// (one window = one tab in v0.4a)
let mainMenu = NSMenu()
let appItem = NSMenuItem()
mainMenu.addItem(appItem)
let appMenu = NSMenu()
appItem.submenu = appMenu
appMenu.addItem(NSMenuItem(title: "Quit Cove Browser", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
let fileItem = NSMenuItem()
mainMenu.addItem(fileItem)
let fileMenu = NSMenu(title: "File")
fileItem.submenu = fileMenu
let newWindow = NSMenuItem(title: "New Window", action: #selector(BrowserController.openNewWindow), keyEquivalent: "n")
newWindow.target = BrowserController.self
fileMenu.addItem(newWindow)
app.mainMenu = mainMenu

extension BrowserController {
    // Cmd+N: spawn a fresh instance of THIS executable. NSWorkspace.openApplication
    // refuses bare executables / relative paths ("The application cannot be
    // opened") — so resolve to an absolute path and use Process instead.
    @objc static func openNewWindow() {
        let argPath = CommandLine.arguments[0]
        var exe = URL(fileURLWithPath: argPath)
        if !FileManager.default.fileExists(atPath: exe.path) {
            exe = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
                .appendingPathComponent(argPath)
        }
        exe = exe.standardizedFileURL.resolvingSymlinksInPath()
        let proc = Process()
        proc.executableURL = exe
        proc.terminationHandler = { _ in } // reap; no zombies
        do {
            try proc.run()
        } catch {
            NSAlert(error: error).runModal()
        }
    }

    @objc static func currentURLForNewWindow() -> String? {
        nil // start page; kept as a hook for pass-current-URL later
    }
}

var startURL: URL? = nil
let cli = CommandLine.arguments
if cli.count > 1, let u = URL(string: cli[1]) {
    startURL = u
}

let controller = BrowserController(startURL: startURL)
controller.window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
app.run()
