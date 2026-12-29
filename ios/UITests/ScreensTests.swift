import XCTest

/// Intent: the approved plan for the app's two screens, which say each route in one sentence, keep the last times when a
/// read fails and say so, and can be read by everyone, in the web app's look in light and dark.
final class ScreensTests: Journey {
  func testShowsRoutesAndSaysWhenTheTimesAreOld() async throws {
    try await open(firstTrainAt: 189)
    XCTAssert(work.waitForExistence(timeout: 15))
    XCTAssertEqual(work.label, "Work. Green Line to Granite Point, 3 minutes, then 9 and 15 minutes. Basalt Point to Bramble Bluff.")
    see("Times are subject to change without notice", in: app)
    picture("routes")

    work.tap()
    see("Basalt Point, you get on here", in: app)
    see("Bramble Bluff, you get off here", in: app)
    picture("route")

    try await stopMetro()
    see("Metro’s data is not answering. Showing the last known times.", in: app, within: 60)
    see("Green Line to Granite Point, about", in: app)
    picture("route-old")
    app.navigationBars.buttons.firstMatch.tap()
    see("Showing the last known times", in: app)
    XCTAssert(work.label.contains("about"))
    picture("routes-old")
  }

  func testCanBeReadByEveryone() async throws {
    // Each thing that cannot be read is a fault of its own.
    continueAfterFailure = true
    let largest = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
    for (look, appearance) in [("light", XCUIDevice.Appearance.light), ("dark", .dark)] {
      for (size, arguments) in [("", []), ("-largest", largest)] {
        XCUIDevice.shared.appearance = appearance
        try await open(firstTrainAt: 189, arguments)
        XCTAssert(work.waitForExistence(timeout: 15))
        XCTAssertEqual(isDark(), appearance == .dark, "The phone did not turn \(look). A new simulated iPhone first needs, once: xcrun simctl ui booted appearance dark, then the same with light.")
        picture("routes-\(look)\(size)")
        try audit()
        openWork()
        picture("route-\(look)\(size)")
        try audit()

        try await ask("/made-up/sign-in?token=\(Self.session)")
        open(session: "__Host-session=\(Self.session)", arguments)
        see("No saved routes", in: app)
        picture("no-routes-\(look)\(size)")
        try audit()

        open(session: "none", arguments)
        XCTAssert(signIn.waitForExistence(timeout: 15))
        picture("signed-out-\(look)\(size)")
        try audit()
      }
    }
  }

  private func audit() throws {
    let button = app.buttons["Show on Lock Screen"]
    let visible = button.exists ? button.frame.minY : app.frame.maxY
    try app.performAccessibilityAudit { issue in
      guard let element = issue.element else { return false }
      switch issue.auditType {
      // iOS holds back how far words in its own bar grow, and the minutes, the largest words there are, grow less than the rest.
      case .dynamicType: return element.label.hasPrefix("Updated") || Int(element.label) != nil
      // The button at the bottom covers the words that are not scrolled up yet.
      case .contrast: return element.frame.maxY > visible
      default: return false
      }
    }
  }
}
