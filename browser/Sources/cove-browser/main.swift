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

final class BrowserController: NSObject, WKNavigationDelegate, WKDownloadDelegate {
    let window: NSWindow
    let webView: WKWebView
    let urlField: NSTextField
    let statusField: NSTextField
    var layoutHandler: (() -> Void)?

    init(startURL: URL?) {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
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

        super.init()

        let back = NSButton(title: "‹", target: self, action: #selector(goBack))
        back.bezelStyle = .rounded
        let fwd = NSButton(title: "›", target: self, action: #selector(goForward))
        fwd.bezelStyle = .rounded
        let reload = NSButton(title: "⟳", target: self, action: #selector(reloadPage))
        reload.bezelStyle = .rounded
        urlField.target = self
        urlField.action = #selector(fieldSubmitted)

        let container = NSView(frame: rect)
        container.autoresizingMask = [.width, .height]
        let bar = NSView()
        bar.addSubview(back)
        bar.addSubview(fwd)
        bar.addSubview(reload)
        bar.addSubview(urlField)
        container.addSubview(bar)
        container.addSubview(webView)
        container.addSubview(statusField)
        window.contentView = container

        layoutHandler = { [weak self] in
            guard let self = self else { return }
            let b = container.bounds
            bar.frame = NSRect(x: 0, y: b.height - 44, width: b.width, height: 44)
            back.frame = NSRect(x: 10, y: 9, width: 34, height: 26)
            fwd.frame = NSRect(x: 46, y: 9, width: 34, height: 26)
            reload.frame = NSRect(x: 82, y: 9, width: 34, height: 26)
            urlField.frame = NSRect(x: 124, y: 9, width: b.width - 136, height: 26)
            webView.frame = NSRect(x: 0, y: 20, width: b.width, height: b.height - 64)
            statusField.frame = NSRect(x: 10, y: 3, width: b.width - 20, height: 15)
        }
        NotificationCenter.default.addObserver(
            forName: NSWindow.didResizeNotification, object: window, queue: nil
        ) { [weak self] _ in self?.layoutHandler?() }
        layoutHandler?()

        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = true

        if let u = startURL {
            load(u)
        } else if let start = Bundle.module.url(forResource: "start", withExtension: "html") {
            webView.loadFileURL(start, allowingReadAccessTo: start.deletingLastPathComponent())
        } else {
            load(URL(string: "https://duckduckgo.com")!)
        }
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
        load(Self.normalize(raw))
    }

    // "youtube.com" → https://youtube.com · anything else → DuckDuckGo search
    static func normalize(_ raw: String) -> URL {
        let looksLikeURL = !raw.contains(" ") &&
            (raw.hasPrefix("http://") || raw.hasPrefix("https://") ||
             raw.hasPrefix("file://") || raw.contains("."))
        let fallback = URL(string: "https://duckduckgo.com/?q=\(raw.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? raw)")!
        if looksLikeURL {
            if raw.hasPrefix("http://") || raw.hasPrefix("https://") || raw.hasPrefix("file://") {
                return URL(string: raw) ?? fallback
            }
            return URL(string: "https://\(raw)") ?? fallback
        }
        return fallback
    }

    // ---- WKNavigationDelegate

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        statusField.stringValue = "Loading…"
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if let u = webView.url { urlField.stringValue = u.absoluteString }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        statusField.stringValue = webView.title ?? ""
        window.title = webView.title ?? "Cove Browser"
        if let u = webView.url { urlField.stringValue = u.absoluteString }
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
    @objc static func openNewWindow() {
        let exe = URL(fileURLWithPath: CommandLine.arguments[0])
        NSWorkspace.shared.openApplication(at: exe, configuration: NSWorkspace.OpenConfiguration())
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
