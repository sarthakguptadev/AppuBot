import XCTest
@testable import HeyAppuCore

final class NotchCalibrationTests: XCTestCase {
    /// How somebody does as they are told, in made-up readings: a finger lands 0.6 s after each step asks for it.
    private struct Hand {
        /// the room's light, and what is left of it under the finger, in lux
        var room = 9.0, under = 4.0
        /// how hard a tap lands, against one that every sensitivity feels
        var force = 1.0
        /// taps the person leaves out, and ones the hand's drawing back shakes the Mac as hard as
        var misses: Set<Int> = [], shakesBack: Set<Int> = []
        /// a pass over the notch jolts the Mac this hard
        var touches = 0.0
        var passes = true
        var lidMovesAt = Double.infinity
        var lampAt = Double.infinity
        var flickers = false
        var silent = false
    }

    private func run(_ hand: Hand) -> [NotchCalibration.Event] {
        var c = NotchCalibration(), said: [NotchCalibration.Event] = []
        var jolts: [(at: Double, force: Double)] = [], shades: [ClosedRange<Double>] = []
        func hear(_ events: [NotchCalibration.Event], _ t: Double) {
            for e in events {
                said.append(e)
                switch e {
                case .taps(let n, next: true) where !hand.misses.contains(n + 1):
                    jolts.append((t + 0.6, hand.force))
                    shades.append(t + 0.5...t + 0.8)
                    if hand.shakesBack.contains(n + 1) { jolts.append((t + 1.35, hand.force)); shades.append(t + 1.25...t + 1.5) }
                case .passes(_, next: true) where hand.passes:
                    if hand.touches > 0 { jolts.append((t + 0.7, hand.touches)) }
                    shades.append(t + 0.6...t + 0.9)
                default: break
                }
            }
        }
        for i in 0..<12_000 {
            let t = Double(i) / 200, still = i % 2 == 0 ? 1.0 : -1.0
            if hand.silent { hear(c.tick(t), t) } else {
                let shake = still * (jolts.first { t >= $0.at && t < $0.at + 0.04 }?.force ?? 0)
                hear(c.moved(0, 0, -1 + still * 0.0005 + shake * 0.03, at: t), t)
                hear(c.rotated(still * 0.1 + shake * 5, 0, 0, at: t), t)
                if i % 50 == 0 { hear(c.lidAngle(t >= hand.lidMovesAt ? 108 : 103, at: t), t) }
                if i % 20 == 0 {
                    let room = t >= hand.lampAt ? hand.room * 2 : hand.flickers && i % 200 == 0 ? hand.room * 0.6 : hand.room
                    hear(c.light(shades.contains { $0.contains(t) } ? room * hand.under / hand.room : room, at: t), t)
                }
            }
            switch said.last { case .picked, .failed: return said; default: continue }
        }
        return said
    }

    func testItSaysEachStepAndPicksStandardWhenItFits() {
        var steps: [NotchCalibration.Event] = [.still]
        for n in 0..<5 { steps += [.taps(n, next: true), .taps(n + 1, next: false)] }
        for n in 0..<2 { steps += [.passes(n, next: true), .passes(n + 1, next: false)] }
        XCTAssertEqual(run(Hand()), steps + [.picked(.standard)])
    }

    func testLightTapsNeedGentle() { XCTAssertEqual(run(Hand(force: 0.15)).last, .picked(.gentle)) }
    func testAFingerThatTakesLittleLightNeedsGentle() { XCTAssertEqual(run(Hand(under: 7.65)).last, .picked(.gentle)) }
    func testPassesThatBrushTheMacNeedFirm() { XCTAssertEqual(run(Hand(touches: 0.29)).last, .picked(.firm)) }

    func testATapLeftOutOrFeltTwiceIsSaid() {
        XCTAssertEqual(run(Hand(misses: [3])).last, .failed(.taps))
        XCTAssertEqual(run(Hand(shakesBack: [2])).last, .failed(.taps))
    }
    func testAPassThatTouchesOrIsLeftOutIsSaid() {
        XCTAssertEqual(run(Hand(touches: 1)).last, .failed(.pass))
        XCTAssertEqual(run(Hand(passes: false)).last, .failed(.pass))
    }
    func testAMovedLidIsSaidAtOnce() { XCTAssertEqual(run(Hand(lidMovesAt: 6)).last, .failed(.lid)) }
    func testADarkRoomIsSaidBeforeAnyTap() { XCTAssertEqual(run(Hand(room: 0.3, under: 0.1)), [.still, .failed(.dark)]) }
    func testLightThatChangesIsSaid() {
        XCTAssertEqual(run(Hand(flickers: true)), [.still, .failed(.light)])
        XCTAssertEqual(run(Hand(misses: [2], lampAt: 5)).last, .failed(.light))
    }
    func testSilentSensorsAreSaid() { XCTAssertEqual(run(Hand(silent: true)), [.still, .failed(.sensors)]) }

    func testItSaysNothingMoreOnceItIsOver() {
        var c = NotchCalibration()
        _ = c.lidAngle(100, at: 0)
        XCTAssertEqual(c.lidAngle(110, at: 1), [.failed(.lid)])
        XCTAssertEqual(c.lidAngle(120, at: 2) + c.tick(60) + c.light(5, at: 61), [])
    }
}
