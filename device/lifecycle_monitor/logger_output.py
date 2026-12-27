"""Small output helpers shared by USB-CDC and simulated text streams."""


def flush_if_supported(output):
    flush = getattr(output, "flush", None)
    if flush is not None:
        flush()


def write_line(output, line):
    output.write(line + "\r\n")
    flush_if_supported(output)
