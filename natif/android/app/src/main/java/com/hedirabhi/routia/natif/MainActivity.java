package com.hedirabhi.routia.natif;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle b) {
        registerPlugin(TachyPlugin.class);
        super.onCreate(b);
    }
}
