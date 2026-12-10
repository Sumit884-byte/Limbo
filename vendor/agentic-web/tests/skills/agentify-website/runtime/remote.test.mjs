// Checks how the skill's runtime finds the network a partner address points to, and that
// the cache and the cycle check use the same key for it.
// Run from the repository root: node --test "tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { RemoteRegistry } from "../../../../skills/agentify-website/runtime/remote.js";

/**
 * Reads partner addresses with RemoteRegistry.peerOf and checks the folder, name and key.
 */
class RemoteRegistryTest {
  /**
   * The folder of a partner network served from a subfolder of its host.
   */
  static PARTNER_BASE = "https://partner.test/tours";

  /**
   * A full address names its own folder and network, whatever the base.
   */
  static testFullAddress() {
    assert.deepEqual(RemoteRegistry.peerOf("https://site.example/redteam/desk_b", RemoteRegistryTest.PARTNER_BASE), {
      folder: "https://site.example/redteam",
      name: "desk_b",
      key: "https://site.example/redteam::desk_b",
    });
  }

  /**
   * A relative address is read against the base, which is the folder of the network that
   * lists it. "/desk_b" is at the root of the partner's host, and "desk_b" is in its folder.
   */
  static testRelativeAddress() {
    assert.equal(RemoteRegistry.peerOf("/desk_b", RemoteRegistryTest.PARTNER_BASE).key, "https://partner.test::desk_b");
    assert.equal(RemoteRegistry.peerOf("desk_b", RemoteRegistryTest.PARTNER_BASE).key, "https://partner.test/tours::desk_b");
  }

  /**
   * The cache and the cycle check use the key that peerOf gives.
   */
  static testSameKeyEverywhere() {
    const peer = RemoteRegistry.peerOf("https://site.example/redteam/desk_b", RemoteRegistryTest.PARTNER_BASE);
    const registry = new RemoteRegistry();
    assert.equal(registry.cacheKey(peer.folder, peer.name), peer.key);
    assert.throws(registry.checkCycle.bind(registry, [peer.key], peer.folder, peer.name), {code: "COMPOSITION_CYCLE"});
  }

  /**
   * An address that is not a URL raises a TypeError.
   */
  static testInvalidAddress() {
    assert.throws(RemoteRegistry.peerOf.bind(null, "http://", RemoteRegistryTest.PARTNER_BASE), TypeError);
  }
}

test("a full partner address names its own folder and network", RemoteRegistryTest.testFullAddress);
test("a relative partner address is read against the folder of the network that lists it", RemoteRegistryTest.testRelativeAddress);
test("the cache and the cycle check use the same key as peerOf", RemoteRegistryTest.testSameKeyEverywhere);
test("an address that is not a URL raises a TypeError", RemoteRegistryTest.testInvalidAddress);
