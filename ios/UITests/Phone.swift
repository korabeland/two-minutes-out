import Vision
import XCTest

/// What each journey does with the phone, and with a copy of the server on the same Mac, whose trains are made up. `PORT`
/// says where that copy listens.
@MainActor
class Journey: XCTestCase {
  static let server = "http://localhost:\(ProcessInfo.processInfo.environment["PORT"] ?? "8787")"
  static let session = String(repeating: "5e", count: 32)

  let app = XCUIApplication()
  /// The Lock Screen, the Home Screen and the space beside the camera.
  let phone = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  override func setUp() async throws {
    continueAfterFailure = false
    XCUIDevice.shared.appearance = .light
  }

  /// Opens the app, signed in and with three saved routes, on trains of which one leaves the first station of `work` in so
  /// many seconds.
  func open(firstTrainAt: Int, _ more: [String] = []) async throws {
    let at = Date.now.timeIntervalSince1970 + Double(firstTrainAt)
    trains = "/made-up?first=F04:\(Int(at * 1000))"
    try await ask(trains)
    try await ask("/made-up/sign-in?token=\(Self.session)&routes=F04-F10:Work,A03-B03:Gym,C04-K02:Dinner")
    open(session: "__Host-session=\(Self.session)", more)
  }

  func open(session: String, _ more: [String] = []) {
    app.launchArguments = ["-server", Self.server, "-session", session] + more
    app.launch()
  }

  private var trains = ""

  /// Metro stops answering the server, which goes on with the trains it read last for up to 15 seconds.
  func stopMetro() async throws {
    try await ask(trains + "&down=GetPrediction")
  }

  /// Tells the copy of the server what to do: see `test/recorded-worker.ts`.
  func ask(_ path: String) async throws {
    // Longer than URLSession's own 60 seconds: GitHub's Mac, when overloaded, has taken 89 to answer.
    let request = URLRequest(url: URL(string: Self.server + path)!, timeoutInterval: 180)
    let (answer, _) = try await URLSession.shared.data(for: request)
    XCTAssertEqual(String(decoding: answer, as: UTF8.self), "set")
  }

  var signIn: XCUIElement { app.buttons["Sign in with Face ID"] }

  var work: XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Work.'")).firstMatch }

  /// Opens the route, and takes away the card that the journey before this one left.
  func openWork() {
    XCTAssert(work.waitForExistence(timeout: 15))
    work.tap()
    let remove = app.buttons["Remove from Lock Screen"]
    if remove.waitForExistence(timeout: 2) { remove.tap() }
    XCTAssert(app.buttons["Show on Lock Screen"].waitForExistence(timeout: 15))
  }

  func see(_ words: String, in place: XCUIApplication, within seconds: TimeInterval = 15, file: StaticString = #filePath, line: UInt = #line) {
    let text = place.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    XCTAssert(text.waitForExistence(timeout: seconds), "“\(words)” did not come", file: file, line: line)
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
  func see(drawn words: String..., inside: Bool = false, top: Double = 1, within seconds: TimeInterval = 45, file: StaticString = #filePath, line: UInt = #line) throws {
    let end = Date.now + seconds
    var last: [String] = []
    repeat {
      last = try drawn(top: top)
      if last.contains(where: { text in words.contains { inside ? text.contains($0) : " \(text)".hasSuffix(" \($0)") } }) { return }
      Thread.sleep(forTimeInterval: 1)
    } while Date.now < end
    XCTFail("\(words) was not drawn, but \(last)", file: file, line: line)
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
