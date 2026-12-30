// Where the Mac plays its sound.
import CoreAudio
import Foundation

private func address(
    _ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

private func readSize(_ id: AudioObjectID, _ property: AudioObjectPropertyAddress) -> UInt32 {
    var property = property
    var size: UInt32 = 0
    return AudioObjectGetPropertyDataSize(id, &property, 0, nil, &size) == noErr ? size : 0
}

private func readName(_ id: AudioObjectID) -> String? {
    var property = address(kAudioObjectPropertyName)
    var name: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(id, &property, 0, nil, &size, &name) == noErr else { return nil }
    return name?.takeRetainedValue() as String?
}

/// A name can be as little as "device 2", and then only this tells that it is a pair of headphones.
private func readKind(_ id: AudioObjectID) -> String {
    var property = address(kAudioDevicePropertyTransportType)
    var kind: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    AudioObjectGetPropertyData(id, &property, 0, nil, &size, &kind)
    switch kind {
    case kAudioDeviceTransportTypeBuiltIn: return "built into the Mac"
    case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE: return "Bluetooth"
    case kAudioDeviceTransportTypeUSB: return "USB"
    case kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort: return "screen"
    case kAudioDeviceTransportTypeAirPlay: return "AirPlay"
    default: return "other"
    }
}

struct Output {
    let id: AudioObjectID
    let name: String
    let kind: String
}

func listOutputs() -> [Output] {
    let system = AudioObjectID(kAudioObjectSystemObject)
    var property = address(kAudioHardwarePropertyDevices)
    var size = readSize(system, property)
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &property, 0, nil, &size, &ids) == noErr else { return [] }
    return ids.compactMap { id in
        let hasOutput = readSize(id, address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput)) > 0
        return hasOutput ? readName(id).map { Output(id: id, name: $0, kind: readKind(id)) } : nil
    }
}

func useOutput(_ name: String) throws {
    guard let output = listOutputs().first(where: { $0.name == name }) else {
        throw Failure(description: "no audio output \(name)")
    }
    var property = address(kAudioHardwarePropertyDefaultOutputDevice)
    var id = output.id
    let status = AudioObjectSetPropertyData(
        AudioObjectID(kAudioObjectSystemObject), &property, 0, nil, UInt32(MemoryLayout<AudioObjectID>.size), &id)
    guard status == noErr else { throw Failure(description: "cannot use \(name): error \(status)") }
}
