import Foundation

/// The one place that reads trains. Everything else asks here and never learns where the answer came from.
enum Server {
  enum Failure: Error {
    /// The server answered that Metro's data could not be read.
    case unavailable
  }

  /// Every saved route.
  static func routes() async throws -> (reply: Reply, at: Date) {
    try await reply(to: "/api/board")
  }

  /// Every saved route, and where the trains of the open one are.
  static func route(_ id: Int) async throws -> (reply: Reply, at: Date) {
    try await reply(to: "/api/board?live=\(id)")
  }

  private static func reply(to path: String) async throws -> (reply: Reply, at: Date) {
    let now = Date.now
    let data = try await MadeUpServer().answer(path, at: now)
    return (try JSONDecoder().decode(Reply.self, from: data), now)
  }
}
