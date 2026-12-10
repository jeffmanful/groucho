import { readFile } from "node:fs/promises"
import path from "node:path"
import { NextResponse } from "next/server"

export async function GET() {
  try {
    const specPath = path.join(process.cwd(), "docs", "api", "openapi.yaml")
    const yaml = await readFile(specPath, "utf8")
    const isPublic =
      process.env.GROUCHO_PUBLIC_DOCS === "true" ||
      process.env.GROUCHO_PUBLIC_DOCS === "1"

    return new NextResponse(yaml, {
      status: 200,
      headers: {
        "Content-Type": "application/yaml; charset=utf-8",
        "Cache-Control": isPublic ? "public, max-age=300" : "private, no-store",
        "Content-Disposition": 'inline; filename="openapi.yaml"',
      },
    })
  } catch (error) {
    console.error("Failed to read OpenAPI specification:", error)
    return NextResponse.json(
      { error: "OpenAPI specification unavailable" },
      { status: 500 },
    )
  }
}
