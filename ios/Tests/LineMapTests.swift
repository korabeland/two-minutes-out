import Foundation
import Testing

/// Intent: the approved plan draws the route line like the web app does, and every bend of it is 45 degrees.
struct LineMapTests {
  @Test("bends only by 45 degrees", arguments: [320.0, 393, 440])
  func bends(width: CGFloat) {
    var route = reading([("a", "4")]).route
    route.endsLine = false
    route.changes = ["Linden Junction"]
    route.legs = [.init(lines: ["OR", "SV"], stops: ["Juno Commons", "Fennel Hill", "Linden Junction"]), .init(lines: ["GR"], stops: ["Linden Junction", "Wren Row"])]
    let subject = LineMap.Subject(Moment(Reading(route, ageSeconds: 0, repliedAt: morning), at: morning))

    let block = LineMap.across(subject, trains: [], .init(width: width, margin: 16))
    #expect(angles(block) == [0, 45])
    let strip = LineMap.strip(subject, trains: [], rows: [20, 61, 102, 143, 184, 225], before: 1, height: 250)
    #expect(angles(strip) == [45, 90, 135])
  }

  /// The directions of all straight pieces, in degrees.
  private func angles(_ map: LineMap) -> Set<Int> {
    Set(
      map.strokes.flatMap { stroke in
        zip(stroke.points, stroke.points.dropFirst()).map { a, b in Int((atan2(b.y - a.y, b.x - a.x) * 180 / .pi).rounded()) }
      })
  }
}
