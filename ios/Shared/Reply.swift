import Foundation

/// The parts of the server's `/api/board` reply that this app shows. The server's words for them are in `src/board.ts` and `src/live.ts`.
struct Reply: Codable {
  var ageSeconds: Int
  var routes: [Route]
  /// The open route, with where its trains are. Only `/api/board?live=ID` has it.
  var live: Route?
}

struct Route: Codable, Hashable, Identifiable {
  struct Leg: Codable, Hashable {
    var lines: [String]
    var stops: [String]
  }

  struct Travel: Codable, Hashable {
    var minutes: Int
  }

  struct Train: Codable, Hashable {
    var line: String?
    var destination: String?
    /// Whole minutes, or `BRD` or `ARR` at the platform. Null is a train without a time.
    var min: String?
    /// False when it is not known whether the train goes where the rider goes.
    var sure: Bool
    /// The rider's station, when the train ends before it.
    var endsBefore: String?
  }

  struct Delay: Codable, Hashable {
    var lines: [String]
    var description: String
  }

  struct Moving: Codable, Hashable {
    var id: String
    /// Pairs of a station of the drawing and the seconds, from the time of the reply, until the train is there.
    var calls: [[Int]]
  }

  var id: Int
  var name: String?
  var from: String
  var to: String
  var legs: [Leg]
  /// False where the line runs on past the end of the route.
  var endsLine: Bool
  var changes: [String]
  var travel: Travel?
  var trains: [Train]
  /// Null when they could not be read, which is not the same as none.
  var delays: [Delay]?

  // Only the open route has these.
  var before: [String]?
  var after: [String]?
  /// For each of `trains`, its id in `moving`, or null.
  var trips: [String?]?
  var moving: [Moving]?
}
