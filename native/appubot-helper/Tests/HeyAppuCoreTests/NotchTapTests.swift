import XCTest
@testable import HeyAppuCore

final class NotchTapTests: XCTestCase {
    /// 6 s of a still Mac in a room of 9 lux, with what happens laid over it; the number of taps felt
    private func taps(light: [ClosedRange<Double>: Double] = [:], jolts: [Double] = [], lidMovesAt: Double? = nil, softFrom soft: Double = .infinity) -> Int {
        var d = NotchTapDetector(), n = 0
        for i in 0..<1200 {
            let t = Double(i) / 200
            let shake = jolts.contains { t >= $0 && t < $0 + 0.04 } ? (i % 2 == 0 ? 1.0 : -1.0) : 0
            let hard = t < soft ? 1.0 : 0.4
            let still = i % 2 == 0 ? 1.0 : -1.0
            d.moved(0, 0, -1 + still * 0.0005 + shake * 0.03 * hard, at: t)
            d.rotated(still * 0.1 + shake * 3 * hard, 0, 0, at: t)
            if i % 50 == 0 { d.lidAngle(lidMovesAt.map { t >= $0 } == true ? 108 : 103, at: t) }
            if i % 20 == 0, d.light(light.first { $0.key.contains(t) }?.value ?? 9, at: t) { n += 1 }
        }
        return n
    }

    func testADipWithAJoltIsATap() { XCTAssertEqual(taps(light: [2.95...3.25: 4], jolts: [3.05]), 1) }
    func testTwoTapsAreTwo() { XCTAssertEqual(taps(light: [1.95...2.25: 4, 3.45...3.75: 4], jolts: [2.05, 3.55]), 2) }
    func testTwoQuickTapsAreTwoAndTheHandDrawingBackIsNone() {
        XCTAssertEqual(taps(light: [2.95...3.15: 4, 3.45...3.65: 4], jolts: [3.05, 3.55]), 2)
        XCTAssertEqual(taps(light: [2.95...3.15: 4, 3.45...3.65: 4], jolts: [3.05, 3.55], softFrom: 3.4), 1)
    }
    func testAShadowIsNot() { XCTAssertEqual(taps(light: [2.95...3.25: 4]), 0) }
    func testABumpOrTypingIsNot() { XCTAssertEqual(taps(jolts: [2, 2.2, 2.4, 2.6, 3, 3.3]), 0) }
    func testTheHandMayShadeItBeforeItLandsOrStayThere() {
        XCTAssertEqual(taps(light: [2.55...2.85: 5], jolts: [3.2]), 1)
        XCTAssertEqual(taps(light: [2.95...4.95: 3], jolts: [3.05, 4, 4.92]), 3)
    }
    func testMovingTheScreenIsNot() { XCTAssertEqual(taps(light: [2.95...3.25: 4], jolts: [3.05], lidMovesAt: 2.6), 0) }
}
