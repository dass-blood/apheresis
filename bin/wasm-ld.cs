// wasm-ld.sh for Windows, where Blood only starts real executables: no .cmd, no
// scripts. src/linker.js compiles this with the csc.exe that ships with Windows,
// which stops at C# 5.
using System;
using System.ComponentModel;
using System.Diagnostics;

static class WasmLd
{
    static int Main()
    {
        // Pass the arguments on exactly as they were quoted; only drop our own name.
        string line = Environment.CommandLine;
        int end = line.StartsWith("\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
        string rest = end > 0 ? line.Substring(end) : "";
        string linker = Environment.GetEnvironmentVariable("APHERESIS_WASM_LD");
        try
        {
            var info = new ProcessStartInfo(linker, "--allow-undefined " + rest.TrimStart());
            info.UseShellExecute = false;
            using (Process process = Process.Start(info))
            {
                process.WaitForExit();
                return process.ExitCode;
            }
        }
        catch (Win32Exception e)
        {
            Console.Error.WriteLine("wasm-ld: can't run " + linker + ": " + e.Message);
            return 127;
        }
    }
}
