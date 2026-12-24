import XCTest

/// Intent: the approved plan for the Lock Screen. After the app has closed, the card counts in minutes, stops at 0 and then
/// says "last known", and ↻ checks again without opening the app. Only iOS itself can show that it does.
final class LockScreenTests: Journey {
  /// The screen stays on, as it does for a rider who watches it.
  func testCountsToZeroThenSaysLastKnown() throws {
    open(firstTrainAt: 130)
    showWork()
    closeAndLock()
    try see(drawn: "1 min", within: 130)
    try see(drawn: "Checked 1 min ago", inside: true, within: 45)
    picture("lock-1-min")
    // iOS switches to the last known time as soon as the train is due, or as late as 75 seconds after that.
    try see(drawn: "0 min", "last known", within: 75)
    picture("lock-due")
    try see(drawn: "last known", within: 130)
    XCTAssertFalse(try drawn().contains { $0.hasSuffix(" min") })
    picture("lock-last-known")
  }

  func testChecksAgainWithoutOpeningTheApp() throws {
    // The launch the app counts from comes a little later than this.
    let down = Date.now + 150
    // The first train has left, and the next one is held four minutes away.
    open(firstTrainAt: -110, downFrom: 145)
    showWork()

    XCUIDevice.shared.press(.home)
    sleep(2)
    picture("island")
    phone.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.035)).press(forDuration: 1.2)
    try see(drawn: "4 min")
    try see(drawn: "Green Line to Branch Av", inside: true)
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

    // A minute passes while the screen is off.
    pressLockButton()
    Thread.sleep(until: down)
    pressLockButton()
    try see(drawn: "3 min", within: 5)
    again.tap()
    try see(drawn: "Could not check", inside: true)
    try see(drawn: "3 min", within: 5)
    picture("lock-could-not-check")
  }

  /// A card left behind makes iOS start the app by itself after the next install, before a journey can say which trains it wants.
  override func tearDown() async throws {
    open(firstTrainAt: 209)
    openWork()
  }

  private func showWork() {
    openWork()
    app.buttons["Show on Lock Screen"].tap()
    XCTAssert(app.buttons["Remove from Lock Screen"].waitForExistence(timeout: 10))
    picture("shown")
  }

  private func closeAndLock() {
    app.terminate()
    pressLockButton()
    pressLockButton()
    // iOS asks once whether the app may show its card, below the card.
    let allow = phone.buttons.matching(NSPredicate(format: "label IN {'Allow', 'Always Allow'}")).firstMatch
    if allow.waitForExistence(timeout: 3) { allow.tap() }
  }
}
