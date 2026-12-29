import XCTest
import notify

/// Intent: the approved plan for signing in. The owner's passkey opens the app, in Apple's own sheet, and keeps it open. An
/// account without routes says so. Signing the app out elsewhere ends it here too.
final class SignInTests: Journey {
  private let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
  /// How long iOS may take for its own part of a sign-in, in seconds. Where Safari was never open before, GitHub's Mac
  /// has needed more than 30 to ask for a passkey.
  private let patience: TimeInterval = 120

  func testSignsInWithAPasskeyUntilItIsSignedOutElsewhere() async throws {
    try await ask("/made-up/sign-in?token=\(Self.session)")
    try makePasskey()

    open(session: "none")
    XCTAssert(signIn.waitForExistence(timeout: 15))
    signIn.tap()
    try usePasskey()
    try see(drawn: "No saved routes", within: patience)
    try see(drawn: "Open the web app")
    picture("no-routes")

    app.launchArguments = []
    app.launch()
    see("No saved routes", in: app)

    // This signs in another device, and out all the rest.
    try await ask("/made-up/sign-in?token=\(Self.session)&routes=F04-F10:Work")
    XCTAssert(signIn.waitForExistence(timeout: 45))
    XCTAssertFalse(work.exists)
  }

  private func makePasskey() throws {
    // What the Simulator does for Features > Face ID > Enrolled. Without it a simulated iPhone keeps no passkey.
    var token: Int32 = 0
    notify_register_check("com.apple.BiometricKit.enrollmentChanged", &token)
    notify_set_state(token, 1)
    notify_post("com.apple.BiometricKit.enrollmentChanged")

    XCUIDevice.shared.system.open(URL(string: Self.server + "/made-up/passkey")!)
    try usePasskey()
    see("The passkey is made", in: safari, within: patience)
  }

  /// Agrees to the passkey that iOS offers, then looks at the phone.
  private func usePasskey() throws {
    let goOn = phone.otherElements["ASAuthorizationControllerContinueButton"].firstMatch
    XCTAssert(goOn.waitForExistence(timeout: patience))
    // A test finds the button while the prompt is still coming in, but iOS drops a tap on it until it stands still.
    try see(drawn: "Add Passkey", "Use Passkey")
    waitUntilStill()
    goOn.tap()
    // iOS 27 gives its Face ID screen 5 seconds to come. On a slow Mac it comes later, and then iOS stops looking, gives
    // the button back and waits to be asked again. iOS 26 looks from the prompt itself, which has no such button.
    let givenBack = goOn.buttons.matching(NSPredicate(format: "enabled == true")).firstMatch
    let end = Date.now + patience
    while Date.now < end {
      // The phone starts to look a moment after the tap, and takes no notice of a face before that.
      notify_post("com.apple.BiometricKit_Sim.pearl.match")
      if goOn.waitForNonExistence(timeout: 1) { return }
      if givenBack.exists { givenBack.tap() }
    }
  }

  private func waitUntilStill() {
    let end = Date.now + 30
    var before = Data()
    var now = XCUIScreen.main.screenshot().pngRepresentation
    while now != before, Date.now < end { (before, now) = (now, XCUIScreen.main.screenshot().pngRepresentation) }
    XCTAssert(now == before, "The screen did not stop moving")
  }
}
