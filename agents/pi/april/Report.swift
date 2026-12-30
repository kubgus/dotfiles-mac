import Foundation

func emit(_ key: String, _ value: Any) {
    let data = try! JSONSerialization.data(withJSONObject: [key: value])
    print(String(decoding: data, as: UTF8.self))
    fflush(stdout)
}

struct Failure: Error, CustomStringConvertible {
    let description: String
}
