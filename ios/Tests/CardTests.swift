import Foundation
import Testing

/// Intent: the approved plan for the Lock Screen. The card counts to one train, ↻ corrects that same train, and the
/// minutes give way to "last known" at the earlier of five minutes after the check and the time the train is due.
struct CardTests {
  @Test("goes old five minutes after the check, or when its train is due if that is sooner", arguments: [("3", 180.0), ("12", 300), ("BRD", 60)])
  func goesOld(minutes: String, seconds: TimeInterval) {
    let card = NextTrain.ContentState(moment([("a", minutes)]))
    #expect(card.goesOld == morning + seconds)
  }

  @Test("says its train has left when the app's own screens drop it, and not before", arguments: ["3", "BRD"])
  func hasLeft(minutes: String) throws {
    let read = reading([("a", minutes)])
    let left = try #require(NextTrain.ContentState(Moment(read, at: morning)).leftAt)
    #expect(!Moment(read, at: left - 1).trains.isEmpty)
    #expect(Moment(read, at: left).trains.isEmpty)
  }

  @Test("stays with its train when the train is late, by Metro's name for it or by its time", arguments: [true, false])
  func followsItsTrain(isNamed: Bool) {
    func name(_ trip: String) -> String? { isNamed ? trip : nil }
    let card = NextTrain.ContentState(moment([(name("a"), "BRD"), (name("b"), "4"), (name("c"), "9")]))
    #expect(card.due == morning + 240)

    let later = NextTrain.ContentState(moment([(name("a"), "1"), (name("b"), "4"), (name("c"), "8")], at: morning + 60), after: card)
    #expect(later.due == morning + 300)
    #expect(later.then == morning + 540)
  }

  @Test("finds its train again after a check in which Metro named none")
  func keepsTheName() {
    let card = NextTrain.ContentState(moment([("a", "BRD"), ("b", "4")]))
    let unnamed = NextTrain.ContentState(moment([(nil, "3")], at: morning + 60), after: card)
    #expect(unnamed.due == morning + 240)

    let later = NextTrain.ContentState(moment([("a", "2"), ("b", "5")], at: morning + 120), after: unnamed)
    #expect(later.due == morning + 420)
  }

  @Test("counts to the next train once its own has left")
  func movesOn() {
    let card = NextTrain.ContentState(moment([("a", "1"), ("b", "8")]))
    let later = NextTrain.ContentState(moment([("b", "6"), ("c", "14")], at: morning + 120), after: card)
    #expect(later.due == morning + 480)
    #expect(later.then == morning + 960)
  }

  @Test("counts to a train that has not left, however old the last check is")
  func skipsWhatHasLeft() {
    let card = NextTrain.ContentState(moment([("a", "1"), ("b", "8"), ("c", "15")], after: 180))
    #expect(card.due == morning + 480)
    #expect(card.then == morning + 900)
  }

  /// What the screen shows of these trains, so many seconds after they were read.
  private func moment(_ trains: [(trip: String?, minutes: String)], at: Date = morning, after seconds: TimeInterval = 0) -> Moment {
    Moment(reading(trains, at: at), at: at + seconds)
  }
}
