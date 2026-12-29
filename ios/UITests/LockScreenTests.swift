import XCTest

/// Intent: the approved plan for the Lock Screen. After the app has closed, the card counts in minutes, stops at 0 and then
/// says "last known", and ↻ checks again without opening the app. A minute after its train was due it says that the train
/// has left, there and beside the camera, instead of standing for hours with the old time. Only iOS itself can show that
/// it does.
final class LockScreenTests: Journey {
  /// The screen stays on, as it does for a rider who watches it.
  func testCountsToZeroThenSaysTheTrainHasLeft() async throws {
    try await open(firstTrainAt: 130)
    showWork()
    closeAndLock()
    try see(drawn: "1 min", within: 130)
    try see(drawn: "Checked 1 min ago", inside: true, within: 45)
    picture("lock-1-min")
    // iOS switches to the last known time as soon as the train is due, or as late as 75 seconds after that.
    try see(drawn: "0 min", "last known", within: 75)
    XCTAssertFalse(try drawn().contains { $0.contains("has left") }, "The train is only just due")
    picture("lock-due")

    try see(drawn: "train has left", inside: true, within: 130)
    XCTAssertFalse(try drawn().contains { $0.contains("last known") || $0.contains("then ") })
    picture("lock-has-left")
    XCUIDevice.shared.press(.home)
    // Beside the camera only, where the app was before it closed.
    try see(drawn: "Gone", top: 0.07)
    picture("island-gone")
  }

  /// A train due well after the card goes old, so that the card is seen to say "last known" while its train is still
  /// coming: iOS may be 75 seconds late with that, which on a nearer train is after the train has left.
  func testSaysLastKnownUntilItsTrainHasLeft() async throws {
    try await open(firstTrainAt: 390)
    showWork()
    closeAndLock()
    try see(drawn: "last known", within: 420)
    XCTAssertFalse(try drawn().contains { $0.hasSuffix(" min") || $0.contains("has left") })
    picture("lock-last-known")
    try see(drawn: "train has left", inside: true, within: 180)
    XCTAssertFalse(try drawn().contains { $0.contains("last known") || $0.contains("then ") })
    picture("lock-old-has-left")
  }

  func testChecksAgainWithoutOpeningTheApp() async throws {
    // The first train has left, and the next one is held four minutes away.
    try await open(firstTrainAt: -110)
    showWork()

    XCUIDevice.shared.press(.home)
    // Beside the camera only: the app's own screen says it too, and stays drawn for a moment.
    try see(drawn: "4 min", top: 0.07)
    picture("island")
    phone.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.035)).press(forDuration: 1.2)
    try see(drawn: "Green Line to Granite Point", inside: true)
    // The opened card draws its minutes apart from those it opened from.
    try see(drawn: "4 min", "3 min")
    picture("island-open")

    closeAndLock()
    try see(drawn: "3 min", within: 90)
    picture("lock-before-check")
    let again = phone.buttons["Check the train again"]
    again.tap()
    try see(drawn: "4 min")
    try see(drawn: "Checked 0 min ago", inside: true)
    XCTAssertNotEqual(app.state, .runningForeground)
    picture("lock-after-check")

    // While the screen is off a minute passes, counted from the check, which a busy Mac can make late.
    try await stopMetro()
    pressLockButton()
    try await Task.sleep(for: .seconds(60))
    pressLockButton()
    try see(drawn: "3 min", within: 5)
    again.tap()
    try see(drawn: "Could not check", inside: true)
    try see(drawn: "3 min", within: 5)
    picture("lock-could-not-check")
  }

  private func showWork() {
    openWork()
    app.buttons["Show on Lock Screen"].tap()
    XCTAssert(app.buttons["Remove from Lock Screen"].waitForExistence(timeout: 10))
    picture("shown")
  }

  /// Leaves iOS's question under the card, whether the app may show it, without an answer. The answer makes iOS start the
  /// closed app, and a start that takes a busy Mac longer than iOS allows fails the journey.
  private func closeAndLock() {
    app.terminate()
    pressLockButton()
    pressLockButton()
  }
}
