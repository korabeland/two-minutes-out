import Vision
import XCTest

/// What each journey does with the phone.
@MainActor
class Journey: XCTestCase {
  let app = XCUIApplication()
  /// The Lock Screen, the Home Screen and the space beside the camera.
  let phone = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  override func setUp() async throws {
    continueAfterFailure = false
    XCUIDevice.shared.appearance = .light
  }

  /// Leaves a working app on the phone, which keeps what a journey asked of the made-up server. A card left behind makes
  /// iOS start the app by itself after the next install, before a journey can say which trains it wants.
  override func tearDown() async throws {
    open(firstTrainAt: 209)
    openWork()
  }

  /// Opens the app. The seconds from now say when a train leaves and, if ever, when the server stops answering.
  func open(firstTrainAt: Int, downFrom: Int? = nil, _ more: [String] = []) {
    app.launchArguments = ["-firstTrainAt", "\(firstTrainAt)", "-downFrom", downFrom.map(String.init) ?? "never"] + more
    app.launch()
  }

  var work: XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Work.'")).firstMatch }

  /// Opens the route, and takes away the card that the journey before this one left.
  func openWork() {
    XCTAssert(work.waitForExistence(timeout: 15))
    work.tap()
    let remove = app.buttons["Remove from Lock Screen"]
    if remove.waitForExistence(timeout: 2) { remove.tap() }
    XCTAssert(app.buttons["Show on Lock Screen"].waitForExistence(timeout: 15))
  }

  func see(_ words: String, in place: XCUIApplication, within seconds: TimeInterval = 15, line: UInt = #line) {
    let text = place.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    XCTAssert(text.waitForExistence(timeout: seconds), "“\(words)” did not come", line: line)
  }

  /// The words that stand on the screen, read from a picture of it. What iOS tells a test about a card or the space
  /// beside the camera can be newer than what it has drawn there. `top` is how much of the screen's height to read.
  func drawn(top: Double = 1) throws -> [String] {
    let request = VNRecognizeTextRequest()
    request.usesLanguageCorrection = false
    request.regionOfInterest = CGRect(x: 0, y: 1 - top, width: 1, height: top)
    try VNImageRequestHandler(cgImage: XCUIScreen.main.screenshot().image.cgImage!).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string.replacing("O min", with: "0 min") }
  }

  /// Waits until one of `words` is drawn, as the last on its line or, for `inside`, anywhere on it. The reader often
  /// takes neighbours for one line, as in “12:01 last known”. GitHub's Mac has taken 14 seconds to draw a card.
  func see(drawn words: String..., inside: Bool = false, top: Double = 1, within seconds: TimeInterval = 45, line: UInt = #line) throws {
    let end = Date.now + seconds
    var last: [String] = []
    repeat {
      last = try drawn(top: top)
      if last.contains(where: { text in words.contains { inside ? text.contains($0) : " \(text)".hasSuffix(" \($0)") } }) { return }
      Thread.sleep(forTimeInterval: 1)
    } while Date.now < end
    XCTFail("\(words) was not drawn, but \(last)", line: line)
  }

  /// Whether the screen is dark, read from a picture of it. XCTest answers with the look it asked for, drawn or not.
  func isDark() -> Bool {
    let pixel = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 1, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
    pixel.draw(XCUIScreen.main.screenshot().image.cgImage!, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    return pixel.data!.load(as: UInt8.self) < 128
  }

  /// Turns the screen off, or on again. XCTest has no public name for that button.
  func pressLockButton() {
    XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
    sleep(2)
  }

  /// Kept with the result, to look at.
  func picture(_ name: String) {
    // Words are there for a test a moment before they are drawn.
    sleep(1)
    let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    picture.name = name
    picture.lifetime = .keepAlways
    add(picture)
  }
}
