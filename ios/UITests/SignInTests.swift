import XCTest
import notify

/// Intent: the approved plan for signing in. The owner's passkey opens the app, in Apple's own sheet, and keeps it open. An
/// account without routes says so. Signing the app out elsewhere ends it here too.
final class SignInTests: Journey {
  private let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")

  func testSignsInWithAPasskeyUntilItIsSignedOutElsewhere() throws {
    try ask("/made-up/sign-in?token=\(Self.session)")
    makePasskey()

    open(session: "none")
    XCTAssert(signIn.waitForExistence(timeout: 15))
    signIn.tap()
    usePasskey()
    try see(drawn: "No saved routes")
    try see(drawn: "Open the web app")
    picture("no-routes")

    app.launchArguments = []
    app.launch()
    see("No saved routes", in: app)

    // This signs in another device, and out all the rest.
    try ask("/made-up/sign-in?token=\(Self.session)&routes=F04-F10:Work")
    XCTAssert(signIn.waitForExistence(timeout: 45))
    XCTAssertFalse(work.exists)
  }

  private func makePasskey() {
    // What the Simulator does for Features > Face ID > Enrolled. Without it a simulated iPhone keeps no passkey.
    var token: Int32 = 0
    notify_register_check("com.apple.BiometricKit.enrollmentChanged", &token)
    notify_set_state(token, 1)
    notify_post("com.apple.BiometricKit.enrollmentChanged")

    XCUIDevice.shared.system.open(URL(string: Self.server + "/made-up/passkey")!)
    let make = safari.buttons["Make a passkey"]
    XCTAssert(make.waitForExistence(timeout: 30))
    make.tap()
    usePasskey()
    see("The passkey is made", in: safari)
  }

  /// Agrees to the passkey that iOS offers, then looks at the phone.
  private func usePasskey() {
    let goOn = phone.otherElements["ASAuthorizationControllerContinueButton"].firstMatch
    XCTAssert(goOn.waitForExistence(timeout: 30))
    goOn.tap()
    // The phone starts to look a moment later, and takes no notice of a face before that.
    let end = Date.now + 15
    repeat { notify_post("com.apple.BiometricKit_Sim.pearl.match") } while !goOn.waitForNonExistence(timeout: 1) && Date.now < end
  }
}
