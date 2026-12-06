"""Download the stock model and the output safety checker used by both worker roles."""
from drapixai_ai.scripts.download_fashn_vton import main as download_fashn


def main() -> None:
    download_fashn(include_safety=True)


if __name__ == "__main__":
    main()
