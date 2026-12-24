package com.pitchplease.tv;

import java.util.Locale;

/** Turns what someone types with a remote into the server's address. */
final class Address {
    private Address() {}

    /** "my-party" and "my-party.onrender.com/host" both become "https://my-party.onrender.com". Null when it can't be one. */
    static String from(String typed) {
        String host = typed.trim().toLowerCase(Locale.ROOT).replaceFirst("^https?://", "").replaceFirst("/.*$", "");
        if (!host.contains(".")) host += ".onrender.com";
        return host.matches("[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+") ? "https://" + host : null;
    }
}
