import Foundation

/// The one place that talks to the web app's server. Everything else asks here.
enum Server {
  enum Failure: Error {
    /// The app is not signed in, or no longer.
    case signedOut
    /// The server could not be reached.
    case noSignal
    /// The server has no times, because Metro's data did not answer it.
    case unavailable
  }

  #if targetEnvironment(simulator)
    /// A simulated iPhone reads a copy of the server on the same Mac, unless `-server` names another.
    static var address: URL { URL(string: UserDefaults.standard.string(forKey: "server") ?? "http://localhost:8787")! }
  #else
    static let address = URL(string: "https://two-minutes-out.korabeland.workers.dev")!
  #endif

  /// Keeps nothing on the phone. The app's sign-in has its own place, in `SignIn`.
  private static let line: URLSession = {
    let settings = URLSessionConfiguration.ephemeral
    settings.httpCookieStorage = nil
    settings.httpShouldSetCookies = false
    settings.urlCache = nil
    // iOS gives ↻ on the Lock Screen about half a minute.
    settings.timeoutIntervalForResource = 15
    return URLSession(configuration: settings)
  }()

  /// Every saved route, and where the trains of the open one are.
  static func board(open route: Int?) async throws(Failure) -> (reply: Reply, at: Date) {
    guard let session = try SignIn.kept() else { throw .signedOut }
    do throws(Failure) {
      // The server leaves the buses out of an answer about one route, even one there is not.
      let (data, _) = try await ask("/api/board?live=\(route ?? 0)", as: session)
      let at = Date.now
      guard let reply = try? JSONDecoder().decode(Reply.self, from: data) else { throw .unavailable }
      return (reply, at)
    } catch {
      if error == .signedOut { SignIn.forget(session) }
      throw error
    }
  }

  static func ask(_ path: String, as session: String? = nil, sending body: [String: String]? = nil) async throws(Failure) -> (Data, HTTPURLResponse) {
    var request = URLRequest(url: URL(string: path, relativeTo: address)!)
    // The name it has in Settings > Devices of the web app.
    request.setValue("iPhone app", forHTTPHeaderField: "User-Agent")
    request.setValue(session, forHTTPHeaderField: "Cookie")
    if let body {
      request.httpMethod = "POST"
      request.httpBody = try? JSONEncoder().encode(body)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      // The server takes changes only from its own pages, and the app counts as one.
      request.setValue(address.absoluteString, forHTTPHeaderField: "Origin")
    }
    guard let (data, response) = try? await line.data(for: request), let response = response as? HTTPURLResponse else { throw .noSignal }
    guard response.statusCode == 200 else {
      let isRefused = response.statusCode == 401 && (try? JSONDecoder().decode([String: String].self, from: data))?["error"] == "signed_out"
      throw isRefused ? .signedOut : .unavailable
    }
    return (data, response)
  }
}

#if targetEnvironment(simulator)
  extension Server {
    /// What a journey wants, as launch arguments: `-server ADDRESS`, and `-session COOKIE` or `-session none` to start signed
    /// in or out. Both are kept, because iOS starts a closed app for ↻ without them.
    static func hear(_ arguments: [String]) {
      func said(_ name: String) -> String? {
        guard let i = arguments.firstIndex(of: name), arguments.indices.contains(i + 1) else { return nil }
        return arguments[i + 1]
      }
      if let address = said("-server") { UserDefaults.standard.set(address, forKey: "server") }
      if let session = said("-session") {
        if let old = try? SignIn.kept() { SignIn.forget(old) }
        if session != "none" { try? SignIn.keep(session) }
      }
    }
  }
#endif
