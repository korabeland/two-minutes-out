import Foundation

let lineNames = ["RD": "Red", "OR": "Orange", "SV": "Silver", "BL": "Blue", "YL": "Yellow", "GR": "Green"]

private func list(_ words: [String], _ last: String = "and") -> String {
  words.count < 2 ? words.first ?? "" : "\(words.dropLast().joined(separator: ", ")) \(last) \(words.last!)"
}

private func names(_ lines: [String]) -> [String] { lines.compactMap { lineNames[$0] } }

/// Which line to take, as "Red Line to Glenmont" or "Orange or Silver Line", and the lines to show beside it.
func takes(_ route: Route, next: Route.Train?) -> (lines: [String], words: String) {
  let lines = route.legs.first?.lines ?? []
  if lines.count == 1, let next, next.sure, let destination = next.destination, let line = next.line, let name = lineNames[line] {
    return ([line], "\(name) Line to \(destination)")
  }
  return (lines, names(lines).isEmpty ? "Line not given" : "\(list(names(lines), "or")) Line")
}

/// Where to change, and for which line, so that no change is told by color alone.
func changes(_ route: Route) -> String? {
  guard !route.changes.isEmpty else { return nil }
  let each = zip(route.changes, route.legs.dropFirst()).map { "\($0) for \(list(names($1.lines), "or"))" }
  return "Change at \(each.joined(separator: ", then "))"
}

/// WMATA's notices about a route, those that hold trains up apart from the rest.
struct Notices {
  struct Notice: Equatable {
    var title: String
    var details: [String]
  }

  var slow: Notice?
  var other: Notice?
  /// The lines to draw broken.
  var broken: Set<String> = []

  private static let late = #"(?<!\bno )\bdelay|\brunning (late|behind)"#
  private static let stopped =
    #"\b(suspend|single.?track|shar\w+ (one|a|the same) track|no (rail |train )?(service|trains)|not (running|stopping)|by-?pass|clos(ed|ure)|shuttle|disabled|disrupt|stopped|holding)"#

  init(_ route: Route) {
    guard let delays = route.delays else { return }
    let mine = Set(route.legs.flatMap(\.lines) + route.trains.compactMap(\.line))
    func says(_ delay: Route.Delay, _ pattern: String) -> Bool {
      delay.description.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }
    func lines(_ some: [Route.Delay]) -> [String] {
      some.flatMap(\.lines).reduce(into: []) { if mine.contains($1), !$0.contains($1) { $0.append($1) } }
    }
    func notice(_ some: [Route.Delay], _ title: String) -> Notice? {
      let on = lines(some)
      guard !some.isEmpty else { return nil }
      // Most notices start with the lines they are for, which the title already says.
      let details = some.map { $0.description.replacing(/^[A-Za-z\/, ]{2,40}\bLines?:\s*/, with: "") }
      return Notice(title: "\(title) the \(list(names(on))) Line\(on.count > 1 ? "s" : "")", details: details)
    }
    let slow = delays.filter { says($0, Self.late) || says($0, Self.stopped) }
    self.slow = notice(slow, slow.contains { says($0, Self.late) } ? "Delays on" : "Service disrupted on")
    other = notice(delays.filter { !slow.contains($0) }, "Alert for")
    broken = Set(lines(slow))
  }
}

/// Why there is no number, in words that claim no more than what was read.
func without(_ route: Route) -> String {
  route.trains.isEmpty ? "No trains running now" : "No later times known"
}

/// Names as a person says them, for a screen reader.
func aloud(_ words: String) -> String {
  words.replacing(/\bAve?\b\.?/, with: "Avenue").replacing(/\bSq\b\.?/, with: "Square").replacing(/\bRd\b\.?/, with: "Road")
}

extension Moment {
  /// The route in one sentence: its delay, name, line, minutes and stations.
  var spoken: String {
    let line = takes(route, next: trains.first?.coming.train).words
    let change = changes(route).map { ", \($0.replacing(/^Change/, with: "change"))" } ?? ""
    let parts = [
      Notices(route).slow?.title, route.name, "\(line), \(lead?.spoken ?? without(route).lowercased())", "\(route.from) to \(route.to)\(change)",
    ]
    return aloud(parts.compactMap { $0.map { "\($0)." } }.joined(separator: " "))
  }
}

extension Moment.Lead {
  var spoken: String {
    if isClock { return "\(big), the last known time" }
    let first = big == "Now" ? "\(unit) now" : "\(isAbout ? "about " : "")\(big) minute\(big == "1" ? "" : "s")"
    let later = then.filter { $0 != "now" }
    return later.isEmpty ? first : "\(first), then \(list(later)) minute\(later.last == "1" ? "" : "s")"
  }
}
